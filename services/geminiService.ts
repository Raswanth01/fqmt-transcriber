import { TranscriptionSegment } from "../types";

function formatFriendlyError(error: any): string {
  const msg = String(error?.message || error || "");
  const lower = msg.toLowerCase();

  if (lower.includes("429") || lower.includes("resource_exhausted") || lower.includes("quota") || lower.includes("rate limit")) {
    return "Gemini rate limit reached (too many transcripts in this minute or day). Wait 60 seconds and click Transcribe again.";
  }
  if (lower.includes("api_key") || lower.includes("api key") || lower.includes("403") || lower.includes("permission_denied")) {
    return "API Key error: Check that GEMINI_API_KEY is set in Vercel Environment Variables.";
  }
  if (lower.includes("413") || lower.includes("payload") || lower.includes("too large") || lower.includes("invalid_argument")) {
    return "Audio file is too large or unsupported for Gemini. Compress it to a smaller .mp3 first.";
  }
  if (lower.includes("503") || lower.includes("overloaded") || lower.includes("unavailable") || lower.includes("500")) {
    return "Gemini servers are temporarily busy. Wait 15 seconds and try again.";
  }
  if (lower.includes("failed to fetch") || lower.includes("networkerror")) {
    return "Network connection dropped while uploading the audio. Check your internet and try again.";
  }
  if (lower.includes("empty response") || lower.includes("could not be repaired")) {
    return "No clear speech could be transcribed from this recording. Check that the audio track isn't muted.";
  }

  return `Transcription failed: ${msg}`;
}

export function timestampToSeconds(ts: string | number): number {
  if (ts === undefined || ts === null) return 0;
  let str = String(ts).trim();
  str = str.replace(/[０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xFEE0));
  str = str.replace(/：/g, ":");
  const clean = str.replace(/,/g, ".").replace(/[^\d:.]/g, "");

  if (!clean.includes(":")) return parseFloat(clean) || 0;

  const parts = clean.split(":").map(p => parseFloat(p) || 0);
  if (parts.length === 3) return (parts[0] * 3600) + (parts[1] * 60) + parts[2];
  if (parts.length === 2) return (parts[0] * 60) + parts[1];
  return parseFloat(clean) || 0;
}

function normalizeTimestamp(ts: string): string {
  if (!ts) return "00:00.000";

  let clean = ts.trim().replace(/,/g, ".").replace(/[^\d:.]/g, "");
  let totalSeconds = 0;

  if (!clean.includes(":") && /^[\d.]+$/.test(clean)) {
    totalSeconds = parseFloat(clean);
  } else {
    const parts = clean.split(":");
    if (parts.length === 3) {
      const h = parseInt(parts[0], 10) || 0;
      const m = parseInt(parts[1], 10) || 0;
      const secParts = parts[2].split(".");
      const s = parseInt(secParts[0], 10) || 0;
      const ms = secParts[1] ? parseFloat("0." + secParts[1]) : 0;
      totalSeconds = h * 3600 + m * 60 + s + ms;
    } else if (parts.length === 2) {
      const m = parseInt(parts[0], 10) || 0;
      const secParts = parts[1].split(".");
      const s = parseInt(secParts[0], 10) || 0;
      const ms = secParts[1] ? parseFloat("0." + secParts[1]) : 0;
      totalSeconds = m * 60 + s + ms;
    }
  }

  if (isNaN(totalSeconds) || totalSeconds < 0) return "00:00.000";

  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60);
  const ms = Math.round((totalSeconds % 1) * 1000);

  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const byteChars = atob(base64);
  const byteArrays: BlobPart[] = [];
  for (let offset = 0; offset < byteChars.length; offset += 65536) {
    const slice = byteChars.slice(offset, offset + 65536);
    const bytes = new Uint8Array(slice.length);
    for (let i = 0; i < slice.length; i++) {
      bytes[i] = slice.charCodeAt(i);
    }
    byteArrays.push(bytes.buffer as ArrayBuffer);
  }
  return new Blob(byteArrays, { type: mimeType });
}

async function parseJsonSafe(res: Response): Promise<any> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Server returned (${res.status}): ${text.slice(0, 140)}`);
  }
}

export async function transcribeAudio(
  modelName: string,
  audioBase64: string,
  mimeType: string,
  signal?: AbortSignal,
  _granularity: "line" | "word" = "line",
  languageHint: string = "",
  questionsText: string = ""
): Promise<TranscriptionSegment[]> {
  try {
    const audioBlob = base64ToBlob(audioBase64, mimeType);

    // 1. Start resumable upload session
    const initRes = await fetch("/api/upload", {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        "x-upload-action": "start",
      },
      body: JSON.stringify({ mimeType, numBytes: audioBlob.size }),
    });
    const initData = await parseJsonSafe(initRes);
    if (!initRes.ok || !initData.uploadUrl) {
      throw new Error(initData.error || "Could not start audio upload.");
    }

    // 2. Upload audio in 2 MB chunks (exact multiple of 256 KB & under Vercel's 4.5 MB limit)
    const CHUNK_SIZE = 2 * 1024 * 1024;
    let offset = 0;
    let fileUri = "";

    while (offset < audioBlob.size) {
      const end = Math.min(offset + CHUNK_SIZE, audioBlob.size);
      const isLast = end >= audioBlob.size;
      const chunk = audioBlob.slice(offset, end);

      const chunkRes = await fetch("/api/upload", {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/octet-stream",
          "x-upload-action": "chunk",
          "x-upload-url": initData.uploadUrl,
          "x-upload-offset": String(offset),
          "x-upload-command": isLast ? "upload, finalize" : "upload",
        },
        body: chunk,
      });

      const chunkData = await parseJsonSafe(chunkRes);
      if (!chunkRes.ok) {
        throw new Error(chunkData.error || `Audio upload failed (${chunkRes.status}).`);
      }

      if (isLast) {
        fileUri = chunkData.fileUri;
      }
      offset = end;
    }

    if (!fileUri) {
      throw new Error("Audio upload finished, but no file reference was returned.");
    }

    // 3. Transcribe via Edge function
    const transcribeRes = await fetch("/api/transcribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        modelName,
        fileUri,
        mimeType,
        languageHint,
        questionsText,
      }),
    });

    const resultData = await parseJsonSafe(transcribeRes);
    if (!transcribeRes.ok) {
      throw new Error(resultData.error || "Transcription failed.");
    }

    const rawSegments = resultData.segments || [];
    if (rawSegments.length === 0) {
      throw new Error("Empty response from Gemini");
    }

    return rawSegments.map((s: any) => ({
      startTime: normalizeTimestamp(String(s.startTime)),
      endTime: normalizeTimestamp(String(s.endTime)),
      speaker: s.speaker ? String(s.speaker) : "Speaker",
      question: s.question ? String(s.question) : "General",
      text: String(s.text),
    }));
  } catch (error: any) {
    if (error.name === "AbortError") throw error;
    console.error(`Transcription error (${modelName}):`, error);
    throw new Error(formatFriendlyError(error));
  }
}