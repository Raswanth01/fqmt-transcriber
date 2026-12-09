
import { GoogleGenAI, Type } from "@google/genai";
import { del } from "@vercel/blob";

const SEGMENT_PROPERTIES_CORE = {
  startTime: {
    type: Type.STRING,
    description:
      "Absolute timestamp in MM:SS.mmm format. Must be chronological.",
  },
  endTime: {
    type: Type.STRING,
    description:
      "Absolute timestamp in MM:SS.mmm format. Must be after startTime.",
  },
  speaker: {
    type: Type.STRING,
    description:
      "Strictly 'Interviewer' or 'Interviewee'. Identify who is actually speaking.",
  },
  question: {
    type: Type.STRING,
    description:
      "Question or topic associated with this segment. Keep the same question across all parts of one answer.",
  },
  text: {
    type: Type.STRING,
    description:
      "Accurate spoken words. Do not summarize, invent, or omit meaningful content.",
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
        required: [
          "startTime",
          "endTime",
          "speaker",
          "question",
          "text",
        ],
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
      const repaired =
        trimmed.substring(0, lastObjectEnd + 1) + "]}";
      const parsed = JSON.parse(repaired);

      if (parsed.segments) return parsed;
    } catch (e) {
      // Continue to failure
    }
  }

  throw new Error(
    "Response structure invalid and could not be repaired."
  );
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
      throw new Error(
        `Failed to read uploaded audio (${audioRes.status}).`
      );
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
          "X-Goog-Upload-Header-Content-Length": String(
            audioBuffer.byteLength
          ),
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
      throw new Error(
        `Gemini file upload init failed (${initRes.status}).`
      );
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

    // 3. Prepare transcription and alignment instructions
    const ai = new GoogleGenAI({ apiKey });

    const isGemini3 = String(modelName).includes("gemini-3");

    const hasQuestionList = Boolean(questionsText.trim());

    const questionsSection = hasQuestionList
      ? `
OFFICIAL INTERVIEW QUESTION LIST:

${questionsText}

Use this list as the reference for matching questions.

QUESTION MATCHING:
- When the interviewer asks a question that clearly corresponds to an item in the official list, use that item's EXACT wording in the question field.
- Match based on the meaning and intent of the spoken question, not merely shared keywords.
- Do not arbitrarily assign an answer to the next question in the document.
- If a question is not clearly represented in the list, use "Unmatched / Follow-up".
- Do not invent or rewrite official question wording.
`
      : `
NO OFFICIAL QUESTION LIST WAS PROVIDED.

- Identify the actual questions asked by the interviewer.
- Use a short, consistent topic label for each distinct question.
- Do not create a new question label just because the answer discusses a related subject.
`;

    const hints = languageHint
      ? `
LANGUAGE CONTEXT:
The speakers use ${languageHint}.
Transcribe English in standard English script.
Preserve natural Indian English and Tamil terms accurately.
Do not translate or unnecessarily formalize spoken language.
`
      : "";

    const systemInstruction = `
You are an expert audio transcriber and interview conversation analyst
working for a college festival magazine (Festember Zine).

Your task is to produce a COMPLETE, timestamped, speaker-labelled
transcript of the interview.

You must carefully distinguish between:
1. What was actually spoken.
2. Which person spoke it.
3. Which interview question the conversation belongs to.

==================================================
PHASE 1: UNDERSTAND THE CONVERSATION
==================================================

Before generating the output, internally analyse the recording in
chronological order.

Identify:
- Every interviewer question.
- Every interviewee response.
- Follow-up questions.
- Clarifications and interruptions.
- Answers that continue across multiple speaking turns.
- Introductory and unrelated conversation.

Do not assume that the order of questions in a document is
automatically the order in which they were asked.

Use the actual audio as the source of truth.

==================================================
PHASE 2: QUESTION-ANSWER ALIGNMENT
==================================================

Follow these rules STRICTLY.

1. A question becomes active when the interviewer actually asks it.

2. The interviewee's response belongs to that active question.

3. If an answer continues across several transcript segments,
   every part must retain the SAME question label.

4. The active question remains unchanged until the interviewer
   asks a genuinely new question.

5. Do not change the question merely because the interviewee
   mentions a different topic, person, event, or experience.

6. Do not assign answers based only on keyword similarity.

7. Do not assume that every new paragraph is a new answer.

8. An interviewer acknowledgement such as "okay", "right",
   "yeah", or "interesting" does not automatically introduce
   a new question.

9. If the interviewer asks a genuine follow-up question,
   treat it as a new question only if it requests new information
   or meaningfully changes the direction of the conversation.

10. If the interviewer interrupts an answer with a follow-up,
    subsequent responses should be associated with that
    follow-up question.

11. If the interviewee continues answering an earlier question
    after a brief acknowledgement or interruption, preserve
    the original question association when appropriate.

12. Never force an uncertain answer into an unrelated question.
    Use "Unmatched / Follow-up" when the association cannot
    be established confidently.

13. Introductory conversation before the first actual question
    must use "General / Intro".

14. An answer must not be assigned to a question simply because
    that question is next in the uploaded document.

${questionsSection}

==================================================
PHASE 3: SEGMENTATION
==================================================

1. Split the transcript at actual speaker changes.

2. Split a speaker's continuous speech into readable segments
   of approximately 15–35 seconds when practical.

3. MOST IMPORTANT: Never allow one segment to contain speech
   belonging to two different questions.

4. If a new interviewer question begins halfway through a
   segment, end the previous segment at that boundary and
   create a new segment for the new question.

5. If an answer continues for a long time, create multiple
   segments but preserve its original question label.

6. Do not split sentences unnecessarily.

7. Preserve chronological order.

==================================================
PHASE 4: SPEAKER IDENTIFICATION
==================================================

Use strictly:
- "Interviewer" for the person asking questions or hosting.
- "Interviewee" for the guest answering.

Do not switch speaker identities randomly.

An interviewer may make comments, give explanations, or tell
stories. These are still Interviewer segments.

An interviewee may ask questions too. Identify the actual
speaker rather than assuming that every question comes from
the interviewer.

==================================================
PHASE 5: TRANSCRIPTION ACCURACY
==================================================

1. Transcribe the entire conversation exhaustively.
2. Do not summarize answers.
3. Do not invent missing words or sentences.
4. Preserve names, incidents, jokes, examples, and important details.
5. Clean up only distracting stutters without changing meaning.
6. Preserve the natural speaking style.
7. Do not omit conversations simply because they are unrelated
   to the official question list.

==================================================
PHASE 6: TIMESTAMPS
==================================================

1. Use absolute timestamps in MM:SS.mmm format.
2. Every segment must have a startTime and endTime.
3. Timestamps must be chronological.
4. Do not fabricate precise timing.
5. Keep timestamps as close as possible to the actual speech boundaries.

==================================================
FINAL VALIDATION BEFORE OUTPUT
==================================================

Internally verify the following:

- Every segment has the correct speaker.
- Every segment has a valid question label.
- Consecutive parts of one answer retain the same question.
- A new question is introduced only when it is actually asked.
- No segment crosses a question boundary.
- No answer has been assigned to an unrelated question.
- The entire recording has been covered.

Return ONLY valid JSON matching the provided response schema.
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

    // 4. Generate transcript
    const response: any = await ai.models.generateContent({
      model: modelName,
      contents: [
        {
          parts: [
            { fileData: { fileUri, mimeType } },
            {
              text: `
Transcribe the entire interview.

Pay particular attention to the chronological relationship
between interviewer questions and interviewee answers.

Do not guess question associations from topic similarity.
Do not combine different questions into one segment.

Return the complete timestamped transcript in the required JSON format.
              `,
            },
          ],
        },
      ],
      config: requestConfig,
    });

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
    console.error("TRANSCRIPTION ERROR:", {
      message: error?.message,
      status: error?.status,
    });

    const status = error?.status || 500;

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
        // Ignore cleanup error
      }
    }
  }
}
