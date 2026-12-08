import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as HandleUploadBody;

    const jsonResponse = await handleUpload({
      token: process.env.BLOB_READ_WRITE_TOKEN,
      body,
      request,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: [
          "audio/mp3",
          "audio/mpeg",
          "audio/wav",
          "audio/mp4",
          "audio/ogg",
          "audio/aac",
        ],
        maximumSizeInBytes: 100 * 1024 * 1024,
      }),
    });

    return Response.json(jsonResponse);
  } catch (err: any) {
    return Response.json(
      { error: String(err?.message || err || "Blob upload failed") },
      { status: 400 }
    );
  }
}