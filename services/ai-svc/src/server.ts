import { serve } from "@hono/node-server";
import { createAiApp } from "./app";

const port = Number(process.env.PORT ?? 3005);
serve({ fetch: createAiApp().fetch, port });
console.log(`[ai-svc] listening on :${port}`);
