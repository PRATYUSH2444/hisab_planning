import { serve } from "@hono/node-server";
import { createGatewayApp } from "./app";

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: createGatewayApp().fetch, port, hostname: "0.0.0.0" });
console.log(`[gateway] Hisab API Gateway listening on http://0.0.0.0:${port}`);
