import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  getLinkedInConfig,
  linkedInCredentialsConfigured,
  webAppOrigin,
} from "./config.js";
import type { AppDatabase } from "./db/index.js";
import { accounts, jobs, posts } from "./db/schema.js";
import { newId } from "./ids.js";
import { saveUploadedImage } from "./media.js";
import {
  listPlatformConstraints,
  platformConstraints,
  type PlatformId as ConstraintPlatformId,
} from "./platformConstraints.js";
import { getPlatformAdapter, listRegisteredAdapters } from "./platforms/registry.js";
import {
  isPublishRequest,
  type OAuthStartResponse,
  type PublishResponse,
} from "./publish.js";
import type { SecretsBackend } from "./secrets/index.js";

const KNOWN_CONSTRAINT_PLATFORMS = new Set<string>(Object.keys(platformConstraints));

function isConstraintPlatformId(value: string): value is ConstraintPlatformId {
  return KNOWN_CONSTRAINT_PLATFORMS.has(value);
}

export type AppEnv = {
  Variables: {
    db: AppDatabase;
    secrets: SecretsBackend;
    dbPath: string;
  };
};

function htmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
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

  app.get("/api/setup", (c) => {
    const linkedin = getLinkedInConfig();
    const adapters = listRegisteredAdapters().map((adapter) => ({
      platform: adapter.platform,
      displayName: adapter.displayName,
      capabilities: adapter.capabilities,
    }));
    return c.json({
      localOnly: true,
      secretsBackend: c.get("secrets").kind,
      dbPath: c.get("dbPath"),
      platforms: adapters,
      linkedin: {
        clientIdConfigured: Boolean(linkedin.clientId),
        clientSecretConfigured: Boolean(linkedin.clientSecret),
        credentialsReady: linkedInCredentialsConfigured(linkedin),
        redirectUri: linkedin.redirectUri,
        mockMode: linkedin.mock,
        envVars: [
          "LINKEDIN_CLIENT_ID",
          "LINKEDIN_CLIENT_SECRET",
          "LINKEDIN_REDIRECT_URI (optional)",
          "HOOTSUITE_ISH_LINKEDIN_MOCK (optional, set to 1 for offline mock)",
        ],
        products: [
          "Sign In with LinkedIn using OpenID Connect",
          "Share on LinkedIn",
        ],
        scopes: ["openid", "profile", "email", "w_member_social"],
      },
    });
  });

  app.get("/api/accounts", async (c) => {
    const rows = await c.get("db").select().from(accounts);
    return c.json({
      accounts: rows.map((row) => ({
        id: row.id,
        platform: row.platform,
        accountId: row.accountId,
        displayName: row.displayName,
        scopes: row.scopes,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
    });
  });

  app.delete("/api/accounts/:id", async (c) => {
    const id = c.req.param("id");
    const db = c.get("db");
    const [row] = await db.select().from(accounts).where(eq(accounts.id, id));
    if (!row) {
      return c.json({ error: "not_found" }, 404);
    }
    await c.get("secrets").delete(row.tokenRef);
    await db.delete(accounts).where(eq(accounts.id, id));
    return c.json({ ok: true });
  });

  app.get("/api/jobs", async (c) => {
    const db = c.get("db");
    const rows = await db
      .select({
        id: jobs.id,
        status: jobs.status,
        attemptCount: jobs.attemptCount,
        lastError: jobs.lastError,
        externalPostId: jobs.externalPostId,
        publishedAt: jobs.publishedAt,
        createdAt: jobs.createdAt,
        updatedAt: jobs.updatedAt,
        postId: jobs.postId,
        caption: posts.caption,
        mediaFileName: posts.mediaFileName,
        accountId: accounts.id,
        accountDisplayName: accounts.displayName,
        platform: accounts.platform,
      })
      .from(jobs)
      .innerJoin(posts, eq(jobs.postId, posts.id))
      .innerJoin(accounts, eq(jobs.accountId, accounts.id))
      .orderBy(desc(jobs.createdAt));

    return c.json({ jobs: rows });
  });

  app.get("/api/oauth/:platform/start", async (c) => {
    const platform = c.req.param("platform");
    const adapter = getPlatformAdapter(platform);
    if (!adapter) {
      if (isConstraintPlatformId(platform)) {
        const constraint = platformConstraints[platform];
        const body: OAuthStartResponse = {
          ok: false,
          error: constraint.enabled ? "not_implemented" : "not_implemented",
          platform,
          message:
            constraint.stubMessage ??
            `OAuth for ${constraint.label} is not available yet.`,
        };
        return c.json(body, 501);
      }
      const body: OAuthStartResponse = {
        ok: false,
        error: "unknown_platform",
        message: `Unknown platform "${platform}".`,
      };
      return c.json(body, 400);
    }

    if (platform === "linkedin" && !linkedInCredentialsConfigured()) {
      const body: OAuthStartResponse = {
        ok: false,
        error: "misconfigured",
        platform: "linkedin",
        message:
          "Configure LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET in .env, or set HOOTSUITE_ISH_LINKEDIN_MOCK=1. See Setup.",
      };
      return c.json(body, 400);
    }

    try {
      const redirectUri =
        platform === "linkedin"
          ? getLinkedInConfig().redirectUri
          : `${new URL(c.req.url).origin}/oauth/${platform}/callback`;
      const started = await adapter.startOAuth({ redirectUri });
      if (!isConstraintPlatformId(platform)) {
        return c.json(
          {
            ok: false,
            error: "unknown_platform",
            message: `Unknown platform "${platform}".`,
          },
          400,
        );
      }
      const body = {
        ok: true as const,
        platform,
        authorizeUrl: started.authorizationUrl,
        // Kept for LinkedIn verify script + Setup/Connect callers.
        authorizationUrl: started.authorizationUrl,
        state: started.state,
        redirectUri,
      };
      return c.json(body);
    } catch (err) {
      return c.json(
        {
          ok: false,
          error: "oauth_start_failed",
          message: err instanceof Error ? err.message : "Unknown error",
        },
        500,
      );
    }
  });

  app.get("/oauth/:platform/callback", async (c) => {
    const platform = c.req.param("platform");
    const adapter = getPlatformAdapter(platform);
    const webOrigin = webAppOrigin();
    const fail = (message: string) =>
      c.redirect(
        `${webOrigin}/?oauth=error&platform=${encodeURIComponent(platform)}&message=${encodeURIComponent(message)}`,
      );

    if (!adapter) {
      return fail(`OAuth for ${platform} is not implemented.`);
    }

    const error = c.req.query("error");
    if (error) {
      const description = c.req.query("error_description") ?? error;
      return fail(description);
    }

    const code = c.req.query("code");
    const state = c.req.query("state");
    if (!code || !state) {
      return fail("Missing code or state on OAuth callback.");
    }

    try {
      const profile = await adapter.finishOAuth({ code, state });
      const db = c.get("db");
      const secrets = c.get("secrets");
      const now = new Date();
      const tokenRef = newId("tok");
      await secrets.set(tokenRef, profile.token);

      const existing = await db
        .select()
        .from(accounts)
        .where(eq(accounts.platform, profile.platform));
      const match = existing.find((row) => row.accountId === profile.accountId);

      if (match) {
        await secrets.delete(match.tokenRef);
        await db
          .update(accounts)
          .set({
            displayName: profile.displayName,
            tokenRef,
            scopes: profile.scopes.join(" "),
            status: "active",
            updatedAt: now,
          })
          .where(eq(accounts.id, match.id));
      } else {
        await db.insert(accounts).values({
          id: newId("acct"),
          platform: profile.platform,
          accountId: profile.accountId,
          displayName: profile.displayName,
          tokenRef,
          scopes: profile.scopes.join(" "),
          status: "active",
          createdAt: now,
          updatedAt: now,
        });
      }

      // Small HTML bridge so browser users see a clear success before returning.
      const safeName = htmlEscape(profile.displayName);
      const returnUrl = `${webOrigin}/?oauth=success&platform=${encodeURIComponent(platform)}`;
      return c.html(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="refresh" content="1;url=${htmlEscape(returnUrl)}" />
    <title>Connected ${htmlEscape(platform)}</title>
    <style>
      body { font-family: system-ui, sans-serif; padding: 2rem; background: #f7f3ea; color: #1c1a16; }
      a { color: #0f6a5c; }
    </style>
  </head>
  <body>
    <p>Connected <strong>${htmlEscape(platform)}</strong> as <strong>${safeName}</strong>.</p>
    <p><a href="${htmlEscape(returnUrl)}">Return to Hootsuite-ish</a></p>
  </body>
</html>`);
    } catch (err) {
      return fail(err instanceof Error ? err.message : "OAuth callback failed");
    }
  });

  app.post("/api/publish", async (c) => {
    const db = c.get("db");
    const secrets = c.get("secrets");
    const contentType = c.req.header("content-type") ?? "";

    let caption = "";
    let accountIds: string[] = [];
    let media:
      | { absolutePath: string; mimeType: string; fileName: string }
      | undefined;
    let composeShape = false;

    try {
      if (contentType.includes("multipart/form-data")) {
        const form = await c.req.parseBody({ all: true });
        caption = String(form.caption ?? "");
        const single = String(form.accountId ?? "");
        const many = form.accountIds;
        if (Array.isArray(many)) {
          accountIds = many.map(String).filter(Boolean);
          composeShape = true;
        } else if (typeof many === "string" && many) {
          accountIds = [many];
          composeShape = true;
        } else if (single) {
          accountIds = [single];
        }
        const file = form.image;
        if (file && typeof file === "object" && "arrayBuffer" in file) {
          const bytes = Buffer.from(await file.arrayBuffer());
          media = saveUploadedImage({
            bytes,
            mimeType: file.type || "application/octet-stream",
            fileName: file.name || "image.jpg",
          });
        }
      } else {
        const body = await c.req.json<unknown>();
        if (isPublishRequest(body)) {
          composeShape = true;
          caption = body.caption;
          accountIds = body.accountIds;
          if (body.media?.localPath) {
            media = {
              absolutePath: body.media.localPath,
              mimeType: body.media.mimeType,
              fileName: body.media.fileName,
            };
          }
        } else {
          const legacy = body as {
            caption?: string;
            accountId?: string;
            accountIds?: string[];
          };
          caption = legacy.caption ?? "";
          if (Array.isArray(legacy.accountIds) && legacy.accountIds.length > 0) {
            accountIds = legacy.accountIds.filter((id) => typeof id === "string");
            composeShape = true;
          } else if (legacy.accountId) {
            accountIds = [legacy.accountId];
          }
        }
      }
    } catch (err) {
      const response: PublishResponse = {
        ok: false,
        error: "validation_error",
        message: err instanceof Error ? err.message : "Invalid publish body",
      };
      return c.json(response, 400);
    }

    if (accountIds.length === 0) {
      const response: PublishResponse = {
        ok: false,
        error: "validation_error",
        message: "Select at least one destination account (accountId or accountIds).",
      };
      return c.json(response, 400);
    }
    if (!caption.trim() && !media) {
      const response: PublishResponse = {
        ok: false,
        error: "validation_error",
        message: "Provide caption text and/or a single image.",
      };
      return c.json(response, 400);
    }

    const rows = await db.select().from(accounts);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const missing = accountIds.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      const response: PublishResponse = {
        ok: false,
        error: "validation_error",
        message: `Unknown account id(s): ${missing.join(", ")}`,
        details: { missing },
      };
      return c.json(response, 400);
    }

    const jobIds: string[] = [];
    const results: Array<{
      accountId: string;
      status: "published" | "failed" | "skipped";
      externalPostId?: string;
      error?: string;
      jobId?: string;
      postId?: string;
    }> = [];

    for (const accountId of accountIds) {
      const account = byId.get(accountId)!;
      if (account.status !== "active") {
        results.push({
          accountId,
          status: "failed",
          error: "Account is not active. Reconnect it first.",
        });
        continue;
      }

      const adapter = getPlatformAdapter(account.platform);
      if (!adapter) {
        results.push({
          accountId,
          status: "failed",
          error: `No publish adapter for ${account.platform}.`,
        });
        continue;
      }

      const token = await secrets.get(account.tokenRef);
      if (!token?.accessToken) {
        results.push({
          accountId,
          status: "failed",
          error: "Stored token missing. Reconnect the account.",
        });
        continue;
      }

      const now = new Date();
      const postId = newId("post");
      const jobId = newId("job");
      jobIds.push(jobId);

      await db.insert(posts).values({
        id: postId,
        caption,
        mediaPath: media?.absolutePath ?? null,
        mediaMimeType: media?.mimeType ?? null,
        mediaFileName: media?.fileName ?? null,
        status: "publishing",
        createdAt: now,
        updatedAt: now,
      });

      await db.insert(jobs).values({
        id: jobId,
        postId,
        accountId: account.id,
        status: "publishing",
        attemptCount: 1,
        createdAt: now,
        updatedAt: now,
      });

      try {
        const result = await adapter.publish({
          caption,
          externalAccountId: account.accountId,
          accessToken: token.accessToken,
          media: media
            ? {
                filePath: media.absolutePath,
                mimeType: media.mimeType,
                fileName: media.fileName,
              }
            : undefined,
        });

        const publishedAt = new Date();
        await db
          .update(jobs)
          .set({
            status: "published",
            externalPostId: result.externalPostId,
            publishedAt,
            updatedAt: publishedAt,
            lastError: null,
          })
          .where(eq(jobs.id, jobId));
        await db
          .update(posts)
          .set({ status: "published", updatedAt: publishedAt })
          .where(eq(posts.id, postId));

        results.push({
          accountId,
          status: "published",
          externalPostId: result.externalPostId,
          jobId,
          postId,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Publish failed";
        const failedAt = new Date();
        await db
          .update(jobs)
          .set({
            status: "failed",
            lastError: message,
            updatedAt: failedAt,
          })
          .where(eq(jobs.id, jobId));
        await db
          .update(posts)
          .set({ status: "failed", updatedAt: failedAt })
          .where(eq(posts.id, postId));

        results.push({
          accountId,
          status: "failed",
          error: message,
          jobId,
          postId,
        });
      }
    }

    const allOk = results.length > 0 && results.every((r) => r.status === "published");
    const first = results[0];

    if (composeShape) {
      if (!allOk) {
        const response: PublishResponse = {
          ok: false,
          error: "publish_failed",
          message: results
            .filter((r) => r.status === "failed")
            .map((r) => r.error ?? "failed")
            .join("; "),
          details: { results },
        };
        return c.json(response, 502);
      }
      const response: PublishResponse = {
        ok: true,
        jobIds,
        results: results.map((r) => ({
          accountId: r.accountId,
          status: r.status,
          externalPostId: r.externalPostId,
          error: r.error,
        })),
      };
      return c.json(response);
    }

    // Legacy single-account LinkedIn verify / Setup Publish tab shape.
    if (!allOk || !first) {
      return c.json(
        {
          ok: false,
          jobId: first?.jobId,
          postId: first?.postId,
          status: "failed",
          error: "publish_failed",
          message: first?.error ?? "Publish failed",
        },
        502,
      );
    }

    return c.json({
      ok: true,
      jobId: first.jobId,
      postId: first.postId,
      status: "published",
      externalPostId: first.externalPostId,
      jobIds,
      results,
    });
  });

  return app;
}
