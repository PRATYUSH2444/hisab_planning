import { serve } from "@hono/node-server";
import { createNotifyApp } from "./app";

const port = Number(process.env.PORT ?? 3006);
serve({ fetch: createNotifyApp().fetch, port });
console.log(`[notify-svc] listening on :${port}`);
