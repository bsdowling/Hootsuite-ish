import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import {
  apiListenPort,
  getLinkedInConfig,
  getMetaConfig,
  getTikTokConfig,
  getXConfig,
  getYouTubeConfig,
  loadLocalEnvFile,
  loadedLocalEnvPath,
} from "./config.js";
import { createDb } from "./db/index.js";
import { defaultDataDir, defaultDbPath } from "./paths.js";
import { createSchedulerWorker } from "./scheduler/worker.js";
import { createDefaultSecretsBackend } from "./secrets/index.js";

loadLocalEnvFile();

const port = apiListenPort();

// Keep DB + secrets under the monorepo `data/` folder regardless of cwd.
process.env.HOOTSUITE_ISH_DATA_DIR ??= defaultDataDir();
process.env.HOOTSUITE_ISH_DB_PATH ??= defaultDbPath();

const { db, dbPath, sqlite } = createDb(process.env.HOOTSUITE_ISH_DB_PATH);
const secrets = createDefaultSecretsBackend();
const scheduler = createSchedulerWorker({ db, secrets });
const app = createApp({ db, secrets, dbPath, scheduler });

scheduler.start();

function shutdown(): void {
  scheduler.stop();
  sqlite.close();
}

process.on("SIGINT", () => {
  shutdown();
  process.exit(0);
});
process.on("SIGTERM", () => {
  shutdown();
  process.exit(0);
});

serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, (info) => {
  const envPath = loadedLocalEnvPath();
  console.log(`[hootsuite-ish] API listening on http://127.0.0.1:${info.port}`);
  console.log(`[hootsuite-ish] SQLite: ${dbPath}`);
  console.log(`[hootsuite-ish] Secrets backend: ${secrets.kind}`);
  console.log(
    `[hootsuite-ish] Env file: ${envPath ?? "none (create .env at the repo root)"}`,
  );
  console.log(`[hootsuite-ish] LinkedIn mock: ${getLinkedInConfig().mock ? "on" : "off"}`);
  console.log(`[hootsuite-ish] TikTok mock: ${getTikTokConfig().mock ? "on" : "off"}`);
  console.log(`[hootsuite-ish] X mock: ${getXConfig().mock ? "on" : "off"}`);
  console.log(`[hootsuite-ish] YouTube mock: ${getYouTubeConfig().mock ? "on" : "off"}`);
  console.log(`[hootsuite-ish] Meta mock: ${getMetaConfig().mock ? "on" : "off"}`);
  console.log(
    `[hootsuite-ish] Scheduler: running (poll ${scheduler.getStatus().pollIntervalMs}ms) — machine must stay awake for scheduled posts`,
  );
});
