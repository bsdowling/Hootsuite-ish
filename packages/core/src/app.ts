import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppDatabase } from "./db/index.js";
import { accounts } from "./db/schema.js";
import {
  listPlatformConstraints,
  platformConstraints,
  type PlatformId,
} from "./platformConstraints.js";
import {
  isPublishRequest,
  type OAuthStartResponse,
  type PublishResponse,
} from "./publish.js";
import type { SecretsBackend } from "./secrets/index.js";

export type AppEnv = {
  Variables: {
    db: AppDatabase;
    secrets: SecretsBackend;
    dbPath: string;
  };
};

const KNOWN_PLATFORMS = new Set<string>(Object.keys(platformConstraints));

function isPlatformId(value: string): value is PlatformId {
  return KNOWN_PLATFORMS.has(value);
}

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

  app.get("/api/platforms", (c) => {
    return c.json({ platforms: listPlatformConstraints() });
  });

  app.get("/api/accounts", async (c) => {
    const rows = await c.get("db").select().from(accounts);
    return c.json({ accounts: rows });
  });

  /**
   * OAuth start — stub until oauth-linkedin (and later platforms) fill this in.
   * Compose UI calls this and surfaces the typed error; workers should return
   * `{ ok: true, authorizeUrl }` with the same response shape.
   */
  app.get("/api/oauth/:platform/start", (c) => {
    const platformParam = c.req.param("platform");
    if (!isPlatformId(platformParam)) {
      const body: OAuthStartResponse = {
        ok: false,
        error: "unknown_platform",
        message: `Unknown platform "${platformParam}".`,
      };
      return c.json(body, 400);
    }

    const platform = platformParam;
    const constraint = platformConstraints[platform];
    if (!constraint.enabled) {
      const body: OAuthStartResponse = {
        ok: false,
        error: "not_implemented",
        platform,
        message:
          constraint.stubMessage ??
          `OAuth for ${constraint.label} is not available yet.`,
      };
      return c.json(body, 501);
    }

    const body: OAuthStartResponse = {
      ok: false,
      error: "not_implemented",
      platform,
      message: `OAuth for ${constraint.label} is owned by the oauth-linkedin worker — connect flow not wired in this compose-ui slice.`,
    };
    return c.json(body, 501);
  });

  /**
   * Publish now — stub until adapters land. Validates the compose payload so
   * the UI contract is stable; oauth-linkedin should implement LinkedIn here.
   */
  app.post("/api/publish", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      const response: PublishResponse = {
        ok: false,
        error: "validation_error",
        message: "Request body must be JSON.",
      };
      return c.json(response, 400);
    }

    if (!isPublishRequest(body)) {
      const response: PublishResponse = {
        ok: false,
        error: "validation_error",
        message:
          "Expected { caption: string, accountIds: string[], media?: { kind: 'image', fileName, mimeType, sizeBytes } }.",
      };
      return c.json(response, 400);
    }

    if (body.accountIds.length === 0) {
      const response: PublishResponse = {
        ok: false,
        error: "validation_error",
        message: "Select at least one destination account.",
      };
      return c.json(response, 400);
    }

    const rows = await c.get("db").select().from(accounts);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const missing = body.accountIds.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      const response: PublishResponse = {
        ok: false,
        error: "validation_error",
        message: `Unknown account id(s): ${missing.join(", ")}`,
        details: { missing },
      };
      return c.json(response, 400);
    }

    const response: PublishResponse = {
      ok: false,
      error: "not_implemented",
      message:
        "Publish adapters are not implemented yet. The oauth-linkedin worker will handle LinkedIn publish-now using this request shape.",
      details: {
        captionLength: body.caption.length,
        accountIds: body.accountIds,
        hasMedia: Boolean(body.media),
      },
    };
    return c.json(response, 501);
  });

  return app;
}
