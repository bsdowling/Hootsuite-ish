import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createDb } from "./db/index.js";
import { defaultDataDir, defaultDbPath } from "./paths.js";
import { createDefaultSecretsBackend } from "./secrets/index.js";

const port = Number(process.env.HOOTSUITE_ISH_API_PORT ?? process.env.PORT ?? 8787);

// Keep DB + secrets under the monorepo `data/` folder regardless of cwd.
process.env.HOOTSUITE_ISH_DATA_DIR ??= defaultDataDir();
process.env.HOOTSUITE_ISH_DB_PATH ??= defaultDbPath();

const { db, dbPath } = createDb(process.env.HOOTSUITE_ISH_DB_PATH);
const secrets = createDefaultSecretsBackend();
const app = createApp({ db, secrets, dbPath });

serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, (info) => {
  console.log(`[hootsuite-ish] API listening on http://127.0.0.1:${info.port}`);
  console.log(`[hootsuite-ish] SQLite: ${dbPath}`);
  console.log(`[hootsuite-ish] Secrets backend: ${secrets.kind}`);
});
