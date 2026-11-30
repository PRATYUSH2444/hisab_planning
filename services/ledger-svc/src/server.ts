import { serve } from "@hono/node-server";
import { createLedgerApp } from "./app";

const port = Number(process.env.PORT ?? 3003);
serve({ fetch: createLedgerApp().fetch, port });
console.log(`[ledger-svc] listening on :${port}`);
