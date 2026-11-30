import { serve } from "@hono/node-server";
import { createAuthApp } from "./app";

const port = Number(process.env.PORT ?? 3001);
serve({ fetch: createAuthApp().fetch, port });
console.log(`[auth-svc] listening on :${port}`);
