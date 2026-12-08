import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { POST as uploadHandler } from "./api/upload";
import { POST as transcribeHandler } from "./api/transcribe";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  process.env.GEMINI_API_KEY = env.GEMINI_API_KEY;

  return {
    plugins: [
      react(),
      {
        name: "local-api-routes",
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (req.url !== "/api/upload" && req.url !== "/api/transcribe") {
              return next();
            }

            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(chunk as Buffer);
            const rawBody = Buffer.concat(chunks);

            const webReq = new Request(`http://localhost${req.url}`, {
              method: req.method,
              headers: req.headers as Record<string, string>,
              body: req.method !== "GET" && req.method !== "HEAD" ? rawBody : undefined,
            });

            const handler = req.url === "/api/upload" ? uploadHandler : transcribeHandler;
            const webRes = await handler(webReq);

            res.statusCode = webRes.status;
            webRes.headers.forEach((v, k) => res.setHeader(k, v));
            res.end(await webRes.text());
          });
        },
      },
    ],
  };
});