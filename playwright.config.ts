import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "@playwright/test";

const localChrome = "C:\\Users\\praka\\AppData\\Local\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe";
const executablePath = fs.existsSync(localChrome) ? localChrome : undefined;

export default defineConfig({
  testDir: "./apps/web/e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:5199",
    viewport: { width: 390, height: 844 },
    launchOptions: executablePath ? { executablePath } : undefined,
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "node services/gateway/dist/server.mjs",
      url: "http://127.0.0.1:3199/api/health",
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        PORT: "3199",
        DATABASE_URL: "memory://",
        PGLITE_DIR: "memory://",
        DEV_LOGIN: "1",
        NODE_ENV: "development",
      },
    },
    {
      command: "pnpm --filter @hisab/web exec vite --host 127.0.0.1 --port 5199 --strictPort",
      url: "http://127.0.0.1:5199",
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        API_PROXY_TARGET: "http://127.0.0.1:3199",
      },
    },
  ],
  outputDir: path.join(process.cwd(), "test-results"),
});
