import { GoogleGenAI, Type } from "@google/genai";
import { TranscriptionSegment } from "../types";

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });

const SEGMENT_PROPERTIES_CORE = {
  startTime: {
    type: Type.STRING,
    description: "Absolute timestamp in MM:SS.mmm format (e.g. '01:05.300').",
  },
  endTime: {
    type: Type.STRING,
    description: "Absolute timestamp in MM:SS.mmm format.",
  },
  speaker: {
    type: Type.STRING,
    description: "Use strictly 'Interviewer' for anyone asking questions/hosting, and 'Interviewee' for the guest answering.",
  },
  question: {
    type: Type.STRING,
    description: "The exact interview question from the provided question list that this segment is asking or answering. Use 'General / Intro' if before the first question.",
  },
  text: {
    type: Type.STRING,
    description: "Transcribed text. Exact words spoken. Clean up distracting stutters slightly while keeping authentic tone.",
  },
};

const LINE_MODE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    segments: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: SEGMENT_PROPERTIES_CORE,
        required: ["startTime", "endTime", "speaker", "question", "text"],
      },
    },
  },
  required: ["segments"],
};

function formatFriendlyError(error: any): string {
  const msg = String(error?.message || error || "");
  const lower = msg.toLowerCase();

  if (lower.includes("429") || lower.includes("resource_exhausted") || lower.includes("quota") || lower.includes("rate limit")) {
    return "Gemini rate limit reached (too many transcripts in this minute or day). Wait 60 seconds and click Transcribe again.";
  }
  if (lower.includes("api_key") || lower.includes("api key") || lower.includes("403") || lower.includes("permission_denied")) {
    return "API Key error: Check that GEMINI_API_KEY is set in Vercel and allowed for this site.";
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
  str = str.replace(/：/g, ':');
  const clean = str.replace(/,/g, '.').replace(/[^\d:.]/g, '');

  if (!clean.includes(':')) return parseFloat(clean) || 0;

  const parts = clean.split(':').map(p => parseFloat(p) || 0);
  if (parts.length === 3) return (parts[0] * 3600) + (parts[1] * 60) + parts[2];
  if (parts.length === 2) return (parts[0] * 60) + parts[1];
  return parseFloat(clean) || 0;
}

function normalizeTimestamp(ts: string): string {
  if (!ts) return "00:00.000";

  let clean = ts.trim().replace(/,/g, '.').replace(/[^\d:.]/g, '');
  let totalSeconds = 0;

  if (!clean.includes(':') && /^[\d.]+$/.test(clean)) {
    totalSeconds = parseFloat(clean);
  } else {
    const parts = clean.split(':');
    if (parts.length === 3) {
      const h = parseInt(parts[0], 10) || 0;
      const m = parseInt(parts[1], 10) || 0;
      const secParts = parts[2].split('.');
      const s = parseInt(secParts[0], 10) || 0;
      const ms = secParts[1] ? parseFloat("0." + secParts[1]) : 0;
      totalSeconds = h * 3600 + m * 60 + s + ms;
    } else if (parts.length === 2) {
      const m = parseInt(parts[0], 10) || 0;
      const secParts = parts[1].split('.');
      const s = parseInt(secParts[0], 10) || 0;
      const ms = secParts[1] ? parseFloat("0." + secParts[1]) : 0;
      totalSeconds = m * 60 + s + ms;
    }
  }

  if (isNaN(totalSeconds) || totalSeconds < 0) return "00:00.000";

  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60);
  const ms = Math.round((totalSeconds % 1) * 1000);

  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function tryRepairJson(jsonString: string): any {
  const trimmed = jsonString.trim();

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed.segments && Array.isArray(parsed.segments)) return parsed;
    if (Array.isArray(parsed)) return { segments: parsed };
  } catch (e) { /* continue */ }

  const lastObjectEnd = trimmed.lastIndexOf('}');
  if (lastObjectEnd !== -1) {
    try {
      const repaired = trimmed.substring(0, lastObjectEnd + 1) + "]}";
      const parsed = JSON.parse(repaired);
      if (parsed.segments) return parsed;
    } catch (e) { /* continue */ }
  }

  throw new Error("Response structure invalid and could not be repaired.");
}

export async function transcribeAudio(
  modelName: string,
  audioBase64: string,
  mimeType: string,
  signal?: AbortSignal,
  _granularity: 'line' | 'word' = 'line',
  languageHint: string = "",
  questionsText: string = ""
): Promise<TranscriptionSegment[]> {
  try {
    if (!process.env.API_KEY) {
      throw new Error("API_KEY missing");
    }

    const isGemini3 = modelName.includes('gemini-3');

    const questionsSection = questionsText.trim()
      ? `
    INTERVIEW QUESTIONS LIST (FROM UPLOADED DOCX):
    ---------------------------------------------------
    ${questionsText}
    ---------------------------------------------------
    QUESTION MAPPING RULES:
    1. Map every spoken turn/segment to the exact question from the list above that is being asked or answered.
    2. Keep the exact wording of the question from the list in the "question" field so segments group cleanly.
    3. If the audio has intro chatter before Question 1, set "question" to "General / Intro".
      `
      : `
    QUESTION MAPPING RULES:
    No question document was uploaded. Infer the question or topic being discussed for each section and put it in the "question" field.
      `;

    const hints = languageHint
      ? `LANGUAGE CONTEXT: The speakers use ${languageHint}. Transcribe English in standard English script and preserve natural Indian English / Tamil terms cleanly.`
      : "";

    const systemInstruction = `
    You are an expert interview transcriber for a college festival magazine (Festember Zine).
    TASK: Transcribe the interview recording into timestamped JSON segments grouped by interview question.

    TIMING & SEGMENTATION RULES:
    1. FORMAT: Timestamps strictly in MM:SS.mmm format (e.g., 02:14.500), strictly chronological.
    2. TURN-BASED PARAGRAPHS: Group each speaker's continuous response into natural, readable paragraph segments (roughly 15–35 seconds or 2–4 sentences per segment) so reviewers can easily seek and edit specific parts.
    3. SPEAKER DIARIZATION: Use strictly "Interviewer" for anyone asking questions/hosting, and "Interviewee" for the guest answering.
    4. COMPLETENESS: Transcribe 100% of the conversation exhaustively without summarizing or skipping sections.

    ${questionsSection}
    ${hints}
    `;

    const requestConfig: any = {
      responseMimeType: "application/json",
      responseSchema: LINE_MODE_SCHEMA,
      temperature: 0.1,
      systemInstruction,
    };

    if (isGemini3) {
      requestConfig.thinkingConfig = { thinkingBudget: 2048 };
    }

    const abortPromise = new Promise<never>((_, reject) => {
      if (signal?.aborted) reject(new DOMException("Aborted", "AbortError"));
      signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    });

    const response: any = await Promise.race([
      ai.models.generateContent({
        model: modelName,
        contents: [
          {
            parts: [
              { inlineData: { data: audioBase64, mimeType } },
              { text: "Transcribe this interview and map all responses under the provided questions." },
            ],
          },
        ],
        config: requestConfig,
      }),
      abortPromise
    ]);

    let text = (response.text || "").trim();
    if (text.startsWith('```json')) {
      text = text.replace(/^```json\s*/, '').replace(/\s*```$/, '');
    } else if (text.startsWith('```')) {
      text = text.replace(/^```\s*/, '').replace(/\s*```$/, '');
    }

    if (!text) throw new Error("Empty response from Gemini");

    const parsed = tryRepairJson(text);
    const rawSegments = parsed.segments || [];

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
    if (error.name === 'AbortError') throw error;
    console.error(`Transcription error (${modelName}):`, error);
    throw new Error(formatFriendlyError(error));
  }
}