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
    const mimeType = req.headers.get("x-file-mime") || "audio/mp3";
    const audioBuffer = await req.arrayBuffer();

    if (!audioBuffer.byteLength) {
      return new Response(
        JSON.stringify({ error: "Empty audio payload received." }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    // 1. Start resumable upload session server-side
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
        body: JSON.stringify({ file: { display_name: "interview_audio.mp3" } }),
      }
    );

    if (!initRes.ok) {
      const errText = await initRes.text();
      return new Response(
        JSON.stringify({ error: `Google upload init failed (${initRes.status}): ${errText}` }),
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

    // 2. Upload binary MP3 directly to Google server-to-server (no browser CORS!)
    const uploadRes = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        "Content-Length": String(audioBuffer.byteLength),
        "X-Goog-Upload-Offset": "0",
        "X-Goog-Upload-Command": "upload, finalize",
      },
      body: audioBuffer,
    });

    if (!uploadRes.ok) {
      const errText = await uploadRes.text();
      return new Response(
        JSON.stringify({ error: `Google file upload failed (${uploadRes.status}): ${errText}` }),
        { status: uploadRes.status, headers: { "Content-Type": "application/json" } }
      );
    }

    const meta = await uploadRes.json();
    const fileUri = meta?.file?.uri;
    if (!fileUri) {
      return new Response(
        JSON.stringify({ error: "No file URI returned by Google." }),
        { status: 502, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ fileUri }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: String(err?.message || err || "Upload failed") }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}