export const config = {
  runtime: "edge",
};

export default async function handler(req: Request) {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return new Response(
      JSON.stringify({ error: "API_KEY missing on server" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  try {
    const action = req.headers.get("x-upload-action") || "start";

    // STEP A: Initialize resumable upload session (< 1 KB JSON)
    if (action === "start") {
      const { mimeType, numBytes } = await req.json();
      const initRes = await fetch(
        `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`,
        {
          method: "POST",
          headers: {
            "X-Goog-Upload-Protocol": "resumable",
            "X-Goog-Upload-Command": "start",
            "X-Goog-Upload-Header-Content-Length": String(numBytes),
            "X-Goog-Upload-Header-Content-Type": mimeType || "audio/mp3",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ file: { display_name: "interview_audio.mp3" } }),
        }
      );

      if (!initRes.ok) {
        const errText = await initRes.text();
        return new Response(
          JSON.stringify({ error: `Upload init failed (${initRes.status}): ${errText}` }),
          { status: initRes.status, headers: { "Content-Type": "application/json" } }
        );
      }

      const uploadUrl = initRes.headers.get("x-goog-upload-url");
      if (!uploadUrl) {
        return new Response(
          JSON.stringify({ error: "Google did not return an upload URL." }),
          { status: 502, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(JSON.stringify({ uploadUrl }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    // STEP B: Forward each <= 3.5 MB chunk to Google's uploadUrl
    if (action === "chunk") {
      const uploadUrl = req.headers.get("x-upload-url");
      const offset = req.headers.get("x-upload-offset") || "0";
      const command = req.headers.get("x-upload-command") || "upload";

      if (!uploadUrl) {
        return new Response(
          JSON.stringify({ error: "Missing x-upload-url header." }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        );
      }

      const chunkBuffer = await req.arrayBuffer();
      const chunkRes = await fetch(uploadUrl, {
        method: "POST",
        headers: {
          "Content-Length": String(chunkBuffer.byteLength),
          "X-Goog-Upload-Offset": offset,
          "X-Goog-Upload-Command": command,
        },
        body: chunkBuffer,
      });

      if (!chunkRes.ok) {
        const errText = await chunkRes.text();
        return new Response(
          JSON.stringify({ error: `Chunk upload failed (${chunkRes.status}): ${errText}` }),
          { status: chunkRes.status, headers: { "Content-Type": "application/json" } }
        );
      }

      if (command.includes("finalize")) {
        const meta = await chunkRes.json();
        return new Response(JSON.stringify({ fileUri: meta?.file?.uri }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Invalid upload action." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: String(err?.message || err || "Upload failed") }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}