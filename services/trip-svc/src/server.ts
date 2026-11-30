import { serve } from "@hono/node-server";
import { createTripApp } from "./app";

const port = Number(process.env.PORT ?? 3002);
serve({ fetch: createTripApp().fetch, port });
console.log(`[trip-svc] listening on :${port}`);
