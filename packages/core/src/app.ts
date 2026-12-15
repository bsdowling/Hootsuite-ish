import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppDatabase } from "./db/index.js";
import { accounts } from "./db/schema.js";
import type { SecretsBackend } from "./secrets/index.js";

export type AppEnv = {
  Variables: {
    db: AppDatabase;
    secrets: SecretsBackend;
    dbPath: string;
  };
};

export function createApp(deps: {
  db: AppDatabase;
  secrets: SecretsBackend;
  dbPath: string;
}) {
  const app = new Hono<AppEnv>();

  app.use(
    "*",
    cors({
      origin: ["http://localhost:5173", "http://127.0.0.1:5173", "tauri://localhost"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type"],
    }),
  );

  app.use("*", async (c, next) => {
    c.set("db", deps.db);
    c.set("secrets", deps.secrets);
    c.set("dbPath", deps.dbPath);
    await next();
  });

  app.get("/api/health", (c) => {
    return c.json({
      ok: true,
      service: "hootsuite-ish",
      secretsBackend: c.get("secrets").kind,
      dbPath: c.get("dbPath"),
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/accounts", async (c) => {
    const rows = await c.get("db").select().from(accounts);
    return c.json({ accounts: rows });
  });

  // OAuth / publish routes land in later todos — keep a clear stub surface.
  app.get("/api/oauth/:platform/start", (c) => {
    const platform = c.req.param("platform");
    return c.json(
      {
        error: "not_implemented",
        message: `OAuth for ${platform} is not implemented in the scaffold. See oauth-linkedin (and later platform) todos.`,
      },
      501,
    );
  });

  app.post("/api/publish", (c) => {
    return c.json(
      {
        error: "not_implemented",
        message: "Publish adapters land after compose-ui + oauth-linkedin.",
      },
      501,
    );
  });

  return app;
}
