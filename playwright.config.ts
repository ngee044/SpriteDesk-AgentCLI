import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

const baseURL = "http://127.0.0.1:3791";
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  use: { baseURL, channel: process.env.PLAYWRIGHT_CHANNEL ?? "chrome" },
  webServer: {
    command: "npm run start -- --port 3791",
    url: baseURL,
    reuseExistingServer: false,
    env: { SPRITEDESK_DATA_DIR: resolve("test-results", "database-" + randomUUID()) },
  },
});
