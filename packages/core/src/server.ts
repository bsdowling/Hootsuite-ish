import { serve } from "@hono/node-server";
import { resolve } from "node:path";
import { createApp } from "./app.js";
import { apiListenPort, loadLocalEnvFile } from "./config.js";
import { createDb } from "./db/index.js";
import { defaultDataDir, defaultDbPath, monorepoRoot } from "./paths.js";
import { createSchedulerWorker } from "./scheduler/worker.js";
import { createDefaultSecretsBackend } from "./secrets/index.js";
import { attachWebUi } from "./web-ui.js";

loadLocalEnvFile();

const port = apiListenPort();

// Keep DB + secrets under the monorepo `data/` folder regardless of cwd.
process.env.HOOTSUITE_ISH_DATA_DIR ??= defaultDataDir();
process.env.HOOTSUITE_ISH_DB_PATH ??= defaultDbPath();

const { db, dbPath } = createDb(process.env.HOOTSUITE_ISH_DB_PATH);
const secrets = createDefaultSecretsBackend();
const scheduler = createSchedulerWorker({ db, secrets });
const app = createApp({ db, secrets, dbPath, scheduler });

const serveWeb =
  process.env.HOOTSUITE_ISH_SERVE_WEB === "1" ||
  process.env.HOOTSUITE_ISH_SERVE_WEB === "true";
if (serveWeb) {
  attachWebUi(app, resolve(monorepoRoot(), "apps/web/dist"));
}

scheduler.start();

serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, (info) => {
  console.log(`[hootsuite-ish] API listening on http://127.0.0.1:${info.port}`);
  if (serveWeb) {
    console.log(`[hootsuite-ish] UI: http://127.0.0.1:${info.port}`);
  }
  console.log(`[hootsuite-ish] SQLite: ${dbPath}`);
  console.log(`[hootsuite-ish] Secrets backend: ${secrets.kind}`);
  console.log(
    `[hootsuite-ish] LinkedIn mock: ${process.env.HOOTSUITE_ISH_LINKEDIN_MOCK === "1" || process.env.HOOTSUITE_ISH_LINKEDIN_MOCK === "true" ? "on" : "off"}`,
  );
  console.log(
    `[hootsuite-ish] TikTok mock: ${process.env.HOOTSUITE_ISH_TIKTOK_MOCK === "1" || process.env.HOOTSUITE_ISH_TIKTOK_MOCK === "true" ? "on" : "off"}`,
  );
  console.log(
    `[hootsuite-ish] Scheduler: running (poll ${scheduler.getStatus().pollIntervalMs}ms) — machine must stay awake for scheduled posts`,
  );
});
