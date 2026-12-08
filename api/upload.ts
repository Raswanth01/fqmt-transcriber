import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";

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

  try {
    const body = (await req.json()) as HandleUploadBody;

    const jsonResponse = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ["audio/mp3", "audio/mpeg", "audio/wav", "audio/mp4", "audio/ogg", "audio/aac"],
        maximumSizeInBytes: 100 * 1024 * 1024, // 100 MB max
      }),
      onUploadCompleted: async () => {},
    });

    return new Response(JSON.stringify(jsonResponse), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: String(err?.message || err || "Blob upload failed") }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }
}