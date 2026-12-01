import fs from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { createGatewayApp } from "./app";

function loadEnvFiles() {
  let dir = process.cwd();
  for (let i = 0; i < 4; i++) {
    for (const file of [".env.local", ".env"]) {
      const candidate = path.join(dir, file);
      if (!fs.existsSync(candidate)) continue;
      const lines = fs.readFileSync(candidate, "utf8").split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith("#")) continue;
        const eq = line.indexOf("=");
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (process.env[key] === undefined || process.env[key] === "") {
          process.env[key] = val;
        }
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
}

loadEnvFiles();

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: createGatewayApp().fetch, port, hostname: "0.0.0.0" });
console.log(`[gateway] Hisab API Gateway listening on http://0.0.0.0:${port}`);
