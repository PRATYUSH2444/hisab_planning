import { serve } from "@hono/node-server";
import { createDiscoveryApp } from "./app";

const port = Number(process.env.PORT ?? 3004);
serve({ fetch: createDiscoveryApp().fetch, port });
console.log(`[discovery-svc] listening on :${port}`);
