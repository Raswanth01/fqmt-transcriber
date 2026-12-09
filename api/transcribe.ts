
import { GoogleGenAI, Type } from "@google/genai";
import { del } from "@vercel/blob";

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

function tryRepairJson(jsonString: string): any {
  const trimmed = jsonString.trim();

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed.segments && Array.isArray(parsed.segments)) return parsed;
    if (Array.isArray(parsed)) return { segments: parsed };
  } catch (e) {
    // Continue to repair attempt
  }

  const lastObjectEnd = trimmed.lastIndexOf("}");
  if (lastObjectEnd !== -1) {
    try {
      const repaired = trimmed.substring(0, lastObjectEnd + 1) + "]}";
      const parsed = JSON.parse(repaired);
      if (parsed.segments) return parsed;
    } catch (e) {
      // Continue to error
    }
  }

  throw new Error("Response structure invalid and could not be repaired.");
}

export async function POST(req: Request): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return Response.json(
      { error: "API_KEY missing on server" },
      { status: 500 }
    );
  }

  let blobUrlToClean = "";

  try {
    const {
      modelName = "gemini-3-flash-preview",
      blobUrl,
      mimeType = "audio/mp3",
      languageHint = "",
      questionsText = "",
    } = await req.json();

    blobUrlToClean = blobUrl || "";

    if (!blobUrl) {
      return Response.json(
        { error: "Missing uploaded audio blob URL." },
        { status: 400 }
      );
    }

    // 1. Fetch audio from Vercel Blob
    const audioRes = await fetch(blobUrl);

    if (!audioRes.ok) {
      throw new Error(`Failed to read uploaded audio (${audioRes.status}).`);
    }

    const audioBuffer = await audioRes.arrayBuffer();

    // 2. Upload audio to Gemini Files API
    const initRes = await fetch(
      `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`,
      {
        method: "POST",
        headers: {
          "X-Goog-Upload-Protocol": "resumable",
          "X-Goog-Upload-Command": "start",
          "X-Goog-Upload-Header-Content-Length": String(audioBuffer.byteLength),
          "X-Goog-Upload-Header-Content-Type": mimeType,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          file: { display_name: "interview_audio.mp3" },
        }),
      }
    );

    const uploadUrl = initRes.headers.get("x-goog-upload-url");

    if (!initRes.ok || !uploadUrl) {
      throw new Error(`Gemini file upload init failed (${initRes.status}).`);
    }

    const uploadRes = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        "Content-Length": String(audioBuffer.byteLength),
        "X-Goog-Upload-Offset": "0",
        "X-Goog-Upload-Command": "upload, finalize",
      },
      body: audioBuffer,
    });

    const uploadMeta = await uploadRes.json();
    const fileUri = uploadMeta?.file?.uri;

    if (!uploadRes.ok || !fileUri) {
      throw new Error("Failed to transfer audio to Gemini.");
    }

    // 3. Prepare transcription request
    const ai = new GoogleGenAI({ apiKey });
    const isGemini3 = String(modelName).includes("gemini-3");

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
      requestConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    // 4. Call Gemini, retrying temporary overload errors
    const retryDelaysMs = [2000, 5000, 10000];

    let response: any;

    for (let attempt = 0; ; attempt++) {
      try {
        response = await ai.models.generateContent({
          model: modelName,
          contents: [
            {
              parts: [
                { fileData: { fileUri, mimeType } },
                {
                  text: "Transcribe this interview and map all responses under the provided questions.",
                },
              ],
            },
          ],
          config: requestConfig,
        });

        break;
      } catch (error: any) {
        const errorStatus = Number(
          error?.status ?? error?.response?.status ?? error?.code
        );

        const errorMessage = String(error?.message || "").toLowerCase();

        const isTemporaryOverload =
          errorStatus === 503 ||
          errorMessage.includes("unavailable") ||
          errorMessage.includes("overloaded");

        // Do not retry quota, authentication, or invalid-request errors.
        if (!isTemporaryOverload || attempt >= retryDelaysMs.length) {
          throw error;
        }

        const delayMs = retryDelaysMs[attempt];

        console.warn(
          `Gemini temporary overload. Retrying in ${delayMs}ms. Attempt ${attempt + 1}/3.`
        );

        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    // 5. Parse Gemini response
    let text = (response.text || "").trim();

    if (text.startsWith("```json")) {
      text = text.replace(/^```json\s*/, "").replace(/\s*```$/, "");
    } else if (text.startsWith("```")) {
      text = text.replace(/^```\s*/, "").replace(/\s*```$/, "");
    }

    if (!text) {
      throw new Error("Empty response from Gemini");
    }

    const parsed = tryRepairJson(text);
    const rawSegments = parsed.segments || [];

    if (rawSegments.length === 0) {
      throw new Error("Empty response from Gemini");
    }

    return Response.json({ segments: rawSegments });

  } catch (error: any) {
    console.error("TRANSCRIPTION ERROR:", error);

    const upstreamStatus = Number(
      error?.status ?? error?.response?.status
    );

    const status =
      Number.isInteger(upstreamStatus) &&
      upstreamStatus >= 400 &&
      upstreamStatus <= 599
        ? upstreamStatus
        : 500;

    return Response.json(
      {
        error: String(error?.message || error || "Server error"),
      },
      { status }
    );

  } finally {
    if (blobUrlToClean) {
      try {
        await del(blobUrlToClean);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}
