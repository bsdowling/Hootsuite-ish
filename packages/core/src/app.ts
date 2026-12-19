import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  getLinkedInConfig,
  getMetaConfig,
  getTikTokConfig,
  getXConfig,
  getYouTubeConfig,
  linkedInCredentialsConfigured,
  metaCredentialsConfigured,
  tikTokCredentialsConfigured,
  xCredentialsConfigured,
  youTubeCredentialsConfigured,
  webAppOrigin,
} from "./config.js";
import type { AppDatabase } from "./db/index.js";
import { accounts, jobs, posts } from "./db/schema.js";
import { newId } from "./ids.js";
import {
  classifyMediaSet,
  getMediaAssetsByIds,
  ingestMediaBytes,
  isFfprobeAvailable,
  listMediaLibrary,
  listPlatformConstraints as listMediaPlatformConstraints,
  mediaLibraryStats,
  packCarouselForPlatform,
  saveUploadedImage,
  saveUploadedMedia,
  saveUploadedVideo,
  validateMediaForPlatform,
  type MediaAsset,
} from "./media.js";
import type { PlatformId as MediaPlatformId } from "./platforms/types.js";
import {
  listPlatformConstraints,
  platformConstraints,
  type PlatformId as ConstraintPlatformId,
} from "./platformConstraints.js";
import { getPlatformAdapter, listRegisteredAdapters } from "./platforms/registry.js";
import type { ConnectedProfile } from "./platforms/types.js";
import {
  consumeMetaPendingSession,
  getMetaPendingSession,
} from "./platforms/meta/session.js";
import { getYouTubePendingSession } from "./platforms/youtube/pending.js";
import {
  isPublishRequest,
  type OAuthStartResponse,
  type PublishResponse,
} from "./publish.js";
import { executeClaimedJob } from "./publish/execute-job.js";
import type { SchedulerWorker } from "./scheduler/worker.js";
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

type ParsedPublishBody = {
  caption: string;
  accountId: string;
  accountIds: string[];
  composeShape: boolean;
  scheduledAtRaw?: string;
  mediaIds: string[];
  photoUrls: string[];
  media?: { absolutePath: string; mimeType: string; fileName: string; photoUrls?: string[] };
  mediaItems: Array<{ absolutePath: string; mimeType: string; fileName: string }>;
};

async function parsePublishBody(c: {
  req: {
    header: (name: string) => string | undefined;
    parseBody: (opts: { all: boolean }) => Promise<Record<string, unknown>>;
    json: <T>() => Promise<T>;
  };
}): Promise<ParsedPublishBody> {
  const contentType = c.req.header("content-type") ?? "";
  let caption = "";
  let accountId = "";
  let accountIds: string[] = [];
  let composeShape = false;
  let scheduledAtRaw: string | undefined;
  let mediaIds: string[] = [];
  let photoUrls: string[] = [];
  let media: ParsedPublishBody["media"];
  let mediaItems: ParsedPublishBody["mediaItems"] = [];

  if (contentType.includes("multipart/form-data")) {
    const form = await c.req.parseBody({ all: true });
    caption = String(form.caption ?? "");
    accountId = String(form.accountId ?? "");
    const many = form.accountIds;
    if (Array.isArray(many)) {
      accountIds = many.map(String).filter(Boolean);
      composeShape = true;
    } else if (typeof many === "string" && many) {
      accountIds = [many];
      composeShape = true;
    }
    if (form.scheduledAt !== undefined && form.scheduledAt !== null && form.scheduledAt !== "") {
      scheduledAtRaw = String(form.scheduledAt);
    }
    if (typeof form.mediaIds === "string" && form.mediaIds.trim()) {
      try {
        const parsed = JSON.parse(form.mediaIds) as unknown;
        if (Array.isArray(parsed)) {
          mediaIds = parsed.map(String);
        }
      } catch {
        mediaIds = form.mediaIds.split(",").map((id: string) => id.trim()).filter(Boolean);
      }
    }
    const rawPhotoUrls = form.photoUrls;
    if (typeof rawPhotoUrls === "string" && rawPhotoUrls.trim()) {
      try {
        const parsed = JSON.parse(rawPhotoUrls) as unknown;
        if (Array.isArray(parsed)) {
          photoUrls = parsed.map(String).filter(Boolean);
        }
      } catch {
        photoUrls = rawPhotoUrls
          .split(/[\n,]/)
          .map((u: string) => u.trim())
          .filter(Boolean);
      }
    }
    const video = form.video;
    const file = form.image;
    if (video && typeof video === "object" && "arrayBuffer" in video) {
      const upload = video as File;
      const bytes = Buffer.from(await upload.arrayBuffer());
      media = await saveUploadedVideo({
        bytes,
        mimeType: upload.type || "video/mp4",
        fileName: upload.name || "video.mp4",
      });
    } else if (file && typeof file === "object" && "arrayBuffer" in file) {
      const upload = file as File;
      const bytes = Buffer.from(await upload.arrayBuffer());
      media = await saveUploadedImage({
        bytes,
        mimeType: upload.type || "application/octet-stream",
        fileName: upload.name || "image.jpg",
      });
    }

    const pushMediaItem = async (fileLike: unknown) => {
      if (fileLike && typeof fileLike === "object" && "arrayBuffer" in fileLike) {
        const upload = fileLike as File;
        const bytes = Buffer.from(await upload.arrayBuffer());
        const stored = await saveUploadedMedia({
          bytes,
          mimeType: upload.type || "application/octet-stream",
          fileName: upload.name || "upload.bin",
        });
        mediaItems.push({
          absolutePath: stored.absolutePath,
          mimeType: stored.mimeType,
          fileName: stored.fileName,
        });
      }
    };
    const manyMedia = form.mediaItems ?? form.images;
    if (Array.isArray(manyMedia)) {
      for (const item of manyMedia) {
        await pushMediaItem(item);
      }
    } else if (manyMedia) {
      await pushMediaItem(manyMedia);
    }
    if (!media && mediaItems.length > 0) {
      const primary = mediaItems[0]!;
      media = {
        absolutePath: primary.absolutePath,
        mimeType: primary.mimeType,
        fileName: primary.fileName,
      };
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
      const maybeMore = body as { scheduledAt?: string; mediaIds?: string[] };
      scheduledAtRaw = maybeMore.scheduledAt;
      mediaIds = maybeMore.mediaIds ?? [];
    } else {
      const legacy = body as {
        caption?: string;
        accountId?: string;
        accountIds?: string[];
        scheduledAt?: string;
        mediaIds?: string[];
        photoUrls?: string[];
      };
      caption = legacy.caption ?? "";
      accountId = legacy.accountId ?? "";
      scheduledAtRaw = legacy.scheduledAt;
      mediaIds = legacy.mediaIds ?? [];
      if (Array.isArray(legacy.photoUrls)) {
        photoUrls = legacy.photoUrls.map(String).filter(Boolean);
      }
      if (Array.isArray(legacy.accountIds) && legacy.accountIds.length > 0) {
        accountIds = legacy.accountIds.filter((id) => typeof id === "string");
        composeShape = true;
      }
    }
  }

  if (accountIds.length === 0 && accountId) {
    accountIds = [accountId];
  }
  if (!accountId && accountIds.length === 1) {
    accountId = accountIds[0]!;
  }

  if (!media && mediaIds.length > 0) {
    const assets = getMediaAssetsByIds(mediaIds);
    if (assets.length !== mediaIds.length) {
      throw new Error("One or more mediaIds were not found in the local library.");
    }
    const primary = assets[0]!;
    media = {
      absolutePath: primary.storedPath,
      mimeType: primary.mimeType,
      fileName: primary.originalName,
    };
  }

  if (photoUrls.length > 0) {
    if (media) {
      media = { ...media, photoUrls };
    } else {
      media = {
        absolutePath: "",
        mimeType: "application/x-photo-urls",
        fileName:
          photoUrls.length > 1
            ? `carousel-${photoUrls.length}.jpg`
            : "photo.jpg",
        photoUrls,
      };
    }
  }

  return {
    caption,
    accountId,
    accountIds,
    composeShape,
    scheduledAtRaw,
    mediaIds,
    photoUrls,
    media,
    mediaItems,
  };
}

function parseScheduledAtUtc(raw: string): Date {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("scheduledAt is required");
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    throw new Error(
      "scheduledAt must be a valid ISO-8601 datetime (UTC preferred, e.g. 2026-12-15T22:00:00.000Z).",
    );
  }
  return date;
}

export function createApp(deps: {
  db: AppDatabase;
  secrets: SecretsBackend;
  dbPath: string;
  scheduler?: SchedulerWorker | null;
}) {
  const app = new Hono<AppEnv>();

  app.use(
    "*",
    cors({
      origin: [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8787",
        "http://127.0.0.1:8787",
        "tauri://localhost",
        "https://tauri.localhost",
      ],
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
    const scheduler = deps.scheduler?.getStatus() ?? null;
    return c.json({
      ok: true,
      service: "hootsuite-ish",
      secretsBackend: c.get("secrets").kind,
      dbPath: c.get("dbPath"),
      timestamp: new Date().toISOString(),
      scheduler: scheduler
        ? {
            running: scheduler.running,
            pollIntervalMs: scheduler.pollIntervalMs,
            lastTickAt: scheduler.lastTickAt,
            processed: scheduler.processed,
            lastError: scheduler.lastError,
          }
        : { running: false, message: "Scheduler not attached to this process." },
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
    const scheduler = deps.scheduler?.getStatus() ?? null;
    return c.json({
      localOnly: true,
      secretsBackend: c.get("secrets").kind,
      dbPath: c.get("dbPath"),
      platforms: adapters,
      scheduler: {
        running: scheduler?.running ?? false,
        pollIntervalMs: scheduler?.pollIntervalMs ?? null,
        note: "Scheduled posts publish while this app (API process) is running and the machine is awake. Optional OS login-item later.",
      },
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
          "HOOTSUITE_ISH_SCHEDULER_POLL_MS (optional, default 5000)",
        ],
        products: [
          "Sign In with LinkedIn using OpenID Connect",
          "Share on LinkedIn",
        ],
        scopes: ["openid", "profile", "email", "w_member_social"],
      },
      tiktok: {
        clientKeyConfigured: Boolean(getTikTokConfig().clientKey),
        clientSecretConfigured: Boolean(getTikTokConfig().clientSecret),
        credentialsReady: tikTokCredentialsConfigured(),
        redirectUri: getTikTokConfig().redirectUri,
        mockMode: getTikTokConfig().mock,
        envVars: [
          "TIKTOK_CLIENT_KEY",
          "TIKTOK_CLIENT_SECRET",
          "TIKTOK_REDIRECT_URI (optional)",
          "HOOTSUITE_ISH_TIKTOK_MOCK (optional, set to 1 for offline mock)",
        ],
        notes: [
          "Content Posting API is video-first; photo/carousel needs PULL_FROM_URL on a verified domain.",
          "Login Kit redirect URIs typically require https — use a tunnel for live OAuth or mock mode offline.",
        ],
      },
      x: {
        clientIdConfigured: Boolean(getXConfig().clientId),
        clientSecretConfigured: Boolean(getXConfig().clientSecret),
        credentialsReady: xCredentialsConfigured(),
        redirectUri: getXConfig().redirectUri,
        mockMode: getXConfig().mock,
        paidApiTierRequired: true,
        envVars: [
          "X_CLIENT_ID",
          "X_CLIENT_SECRET (optional for public PKCE)",
          "X_REDIRECT_URI (optional)",
          "HOOTSUITE_ISH_X_MOCK (optional)",
        ],
        notes: [
          "Paid X API tier required for reliable tweet write. Free tier is not enough.",
        ],
      },
      youtube: {
        clientIdConfigured: Boolean(getYouTubeConfig().clientId),
        clientSecretConfigured: Boolean(getYouTubeConfig().clientSecret),
        credentialsReady: youTubeCredentialsConfigured(),
        redirectUri: getYouTubeConfig().redirectUri,
        mockMode: getYouTubeConfig().mock,
        envVars: [
          "YOUTUBE_CLIENT_ID (or GOOGLE_CLIENT_ID)",
          "YOUTUBE_CLIENT_SECRET (or GOOGLE_CLIENT_SECRET)",
          "YOUTUBE_REDIRECT_URI (optional)",
          "HOOTSUITE_ISH_YOUTUBE_MOCK (optional)",
        ],
        notes: [
          "After Google login, pick a YouTube channel.",
          "Publish is video upload with title + description.",
        ],
      },
      meta: {
        appIdConfigured: Boolean(getMetaConfig().appId),
        appSecretConfigured: Boolean(getMetaConfig().appSecret),
        credentialsReady: metaCredentialsConfigured(),
        redirectUri: getMetaConfig().redirectUri,
        mockMode: getMetaConfig().mock,
        graphVersion: getMetaConfig().graphVersion,
        envVars: [
          "META_APP_ID",
          "META_APP_SECRET",
          "META_REDIRECT_URI (optional)",
          "META_GRAPH_VERSION (optional)",
          "HOOTSUITE_ISH_META_MOCK (optional, set to 1 for offline mock)",
        ],
        products: ["Facebook Login", "pages_show_list / pages_manage_posts", "instagram_basic / instagram_content_publish"],
        scopes: [
          "public_profile",
          "email",
          "pages_show_list",
          "pages_read_engagement",
          "pages_manage_posts",
          "instagram_basic",
          "instagram_content_publish",
        ],
        notes: [
          "Use Add Facebook account, then enable Page / Instagram Professional / personal destinations.",
          "Personal Instagram accounts cannot be connected or published via the API.",
        ],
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
        destinationKind: row.destinationKind,
        metaUserId: row.metaUserId,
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

  app.get("/api/media/constraints", (c) => {
    return c.json({
      platforms: listMediaPlatformConstraints(),
    });
  });

  app.get("/api/media", async (c) => {
    const assets = listMediaLibrary();
    const stats = mediaLibraryStats();
    const ffprobe = await isFfprobeAvailable();
    return c.json({
      assets,
      stats,
      ffprobeAvailable: ffprobe,
    });
  });

  app.post("/api/media", async (c) => {
    try {
      const form = await c.req.parseBody({ all: true });
      const files: File[] = [];
      const raw = form.file ?? form.files ?? form.media;
      if (Array.isArray(raw)) {
        for (const item of raw) {
          if (item && typeof item === "object" && "arrayBuffer" in item) {
            files.push(item as File);
          }
        }
      } else if (raw && typeof raw === "object" && "arrayBuffer" in raw) {
        files.push(raw as File);
      }

      if (files.length === 0) {
        return c.json(
          { error: "bad_request", message: "Attach one or more files as file/files/media." },
          400,
        );
      }

      const assets: MediaAsset[] = [];
      for (const file of files) {
        const bytes = Buffer.from(await file.arrayBuffer());
        const asset = await ingestMediaBytes({
          bytes,
          mimeType: file.type || "application/octet-stream",
          fileName: file.name || "upload.bin",
        });
        assets.push(asset);
      }

      return c.json({
        ok: true,
        assets,
        mediaSet: classifyMediaSet(assets),
        ffprobeAvailable: await isFfprobeAvailable(),
      });
    } catch (err) {
      return c.json(
        {
          error: "ingest_failed",
          message: err instanceof Error ? err.message : "Media ingest failed",
        },
        400,
      );
    }
  });

  app.post("/api/media/validate", async (c) => {
    try {
      const body = await c.req.json<{
        mediaIds?: string[];
        platforms?: string[];
      }>();
      const mediaIds = body.mediaIds ?? [];
      const platforms = (body.platforms ?? ["linkedin"]) as MediaPlatformId[];
      const assets = getMediaAssetsByIds(mediaIds);
      if (mediaIds.length > 0 && assets.length !== mediaIds.length) {
        return c.json(
          {
            error: "not_found",
            message: "One or more mediaIds were not found in the local library.",
          },
          404,
        );
      }
      const mediaSet = classifyMediaSet(assets);
      const checks = platforms.map((platform) => validateMediaForPlatform(mediaSet, platform));
      const packs = platforms.map((platform) => packCarouselForPlatform(assets, platform));
      return c.json({ mediaSet, checks, packs });
    } catch (err) {
      return c.json(
        {
          error: "bad_request",
          message: err instanceof Error ? err.message : "Invalid validate body",
        },
        400,
      );
    }
  });

  app.get("/api/jobs", async (c) => {
    const db = c.get("db");
    const rows = await db
      .select({
        id: jobs.id,
        status: jobs.status,
        attemptCount: jobs.attemptCount,
        lastError: jobs.lastError,
        errorKind: jobs.errorKind,
        externalPostId: jobs.externalPostId,
        scheduledAt: jobs.scheduledAt,
        nextAttemptAt: jobs.nextAttemptAt,
        publishedAt: jobs.publishedAt,
        createdAt: jobs.createdAt,
        updatedAt: jobs.updatedAt,
        postId: jobs.postId,
        postStatus: posts.status,
        caption: posts.caption,
        mediaFileName: posts.mediaFileName,
        accountId: accounts.id,
        accountDisplayName: accounts.displayName,
        accountStatus: accounts.status,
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

    if (platform === "tiktok" && !tikTokCredentialsConfigured()) {
      const body: OAuthStartResponse = {
        ok: false,
        error: "misconfigured",
        platform: "tiktok",
        message:
          "Configure TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET in .env, or set HOOTSUITE_ISH_TIKTOK_MOCK=1. See Setup.",
      };
      return c.json(body, 400);
    }

    if (platform === "x" && !xCredentialsConfigured()) {
      const body: OAuthStartResponse = {
        ok: false,
        error: "misconfigured",
        platform: "x",
        message:
          "Configure X_CLIENT_ID in .env (paid API tier required for live posting), or set HOOTSUITE_ISH_X_MOCK=1. See Setup.",
      };
      return c.json(body, 400);
    }

    if (platform === "youtube" && !youTubeCredentialsConfigured()) {
      const body: OAuthStartResponse = {
        ok: false,
        error: "misconfigured",
        platform: "youtube",
        message:
          "Configure YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in .env, or set HOOTSUITE_ISH_YOUTUBE_MOCK=1. See Setup.",
      };
      return c.json(body, 400);
    }

    if (platform === "facebook" && !metaCredentialsConfigured()) {
      const body: OAuthStartResponse = {
        ok: false,
        error: "misconfigured",
        platform: "facebook",
        message:
          "Configure META_APP_ID and META_APP_SECRET in .env, or set HOOTSUITE_ISH_META_MOCK=1. See Setup.",
      };
      return c.json(body, 400);
    }

    if (platform === "instagram") {
      const body: OAuthStartResponse = {
        ok: false,
        error: "use_facebook_login",
        platform: "instagram",
        message:
          "Instagram uses Meta Facebook Login. Use Add Facebook account, then enable linked Professional IG destinations. Personal Instagram is not supported via the API.",
      };
      return c.json(body, 400);
    }

    try {
      const redirectUri =
        platform === "linkedin"
          ? getLinkedInConfig().redirectUri
          : platform === "tiktok"
            ? getTikTokConfig().redirectUri
            : platform === "x"
              ? getXConfig().redirectUri
              : platform === "youtube"
                ? getYouTubeConfig().redirectUri
                : platform === "facebook"
                  ? getMetaConfig().redirectUri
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
      return c.json({
        ok: true,
        platform,
        authorizeUrl: started.authorizationUrl,
        authorizationUrl: started.authorizationUrl,
        state: started.state,
        redirectUri,
      });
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

  app.get("/api/meta/sessions/:sessionId", (c) => {
    const session = getMetaPendingSession(c.req.param("sessionId"));
    if (!session) {
      return c.json(
        {
          error: "session_expired",
          message: "Meta destination session expired. Run Add Facebook account again.",
        },
        404,
      );
    }
    return c.json({
      sessionId: session.id,
      metaUserId: session.metaUserId,
      metaUserName: session.metaUserName,
      personalInstagramUnsupported: true,
      destinations: session.destinations.map((dest) => ({
        id: dest.id,
        kind: dest.kind,
        platform: dest.platform,
        accountId: dest.accountId,
        displayName: dest.displayName,
        pageId: dest.pageId,
        igUsername: dest.igUsername,
      })),
      notes: [
        "Personal Instagram accounts cannot be connected or published via the API.",
        "Only Professional Instagram accounts linked to a Facebook Page appear below.",
      ],
    });
  });

  app.post("/api/meta/sessions/:sessionId/enable", async (c) => {
    const sessionId = c.req.param("sessionId");
    const session = getMetaPendingSession(sessionId);
    if (!session) {
      return c.json(
        {
          error: "session_expired",
          message: "Meta destination session expired. Run Add Facebook account again.",
        },
        404,
      );
    }

    let destinationIds: string[] = [];
    try {
      const body = await c.req.json<{ destinationIds?: string[] }>();
      destinationIds = body.destinationIds ?? [];
    } catch {
      return c.json(
        { error: "bad_request", message: "Expected JSON { destinationIds: string[] }" },
        400,
      );
    }

    if (!destinationIds.length) {
      return c.json(
        {
          error: "bad_request",
          message: "Select at least one Page, IG, or personal destination.",
        },
        400,
      );
    }

    const selected = session.destinations.filter((dest) => destinationIds.includes(dest.id));
    if (!selected.length) {
      return c.json(
        { error: "bad_request", message: "No matching destinations in this session." },
        400,
      );
    }

    const db = c.get("db");
    const secrets = c.get("secrets");
    const now = new Date();
    const enabled: Array<{ id: string; displayName: string; platform: string }> = [];

    for (const dest of selected) {
      const tokenRef = newId("tok");
      await secrets.set(tokenRef, {
        accessToken: dest.accessToken,
        expiresAt: session.expiresAt,
        raw: {
          destinationKind: dest.kind,
          pageId: dest.pageId,
          metaUserId: dest.metaUserId,
          metaUserName: dest.metaUserName,
          igUsername: dest.igUsername,
          userAccessToken: session.userAccessToken,
        },
      });

      const existing = await db
        .select()
        .from(accounts)
        .where(eq(accounts.platform, dest.platform));
      const match = existing.find((row) => row.accountId === dest.accountId);

      if (match) {
        await secrets.delete(match.tokenRef);
        await db
          .update(accounts)
          .set({
            displayName: dest.displayName,
            tokenRef,
            scopes: session.scopes.join(" "),
            status: "active",
            destinationKind: dest.kind,
            metaUserId: dest.metaUserId,
            updatedAt: now,
          })
          .where(eq(accounts.id, match.id));
        enabled.push({
          id: match.id,
          displayName: dest.displayName,
          platform: dest.platform,
        });
      } else {
        const id = newId("acct");
        await db.insert(accounts).values({
          id,
          platform: dest.platform,
          accountId: dest.accountId,
          displayName: dest.displayName,
          tokenRef,
          scopes: session.scopes.join(" "),
          status: "active",
          destinationKind: dest.kind,
          metaUserId: dest.metaUserId,
          createdAt: now,
          updatedAt: now,
        });
        enabled.push({ id, displayName: dest.displayName, platform: dest.platform });
      }
    }

    consumeMetaPendingSession(sessionId);
    return c.json({ ok: true, accounts: enabled });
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
      const finished = await adapter.finishOAuth({ code, state });
      if (finished.kind === "choose_destination") {
        if (finished.platform === "facebook") {
          const returnUrl = `${webOrigin}/?oauth=meta_select&session=${encodeURIComponent(finished.sessionId)}&platform=facebook`;
          const hint = htmlEscape(
            finished.hint ??
              "Next: choose Facebook Pages, linked Instagram Professional accounts, or personal (if available).",
          );
          return c.html(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="refresh" content="1;url=${htmlEscape(returnUrl)}" />
    <title>Select Meta destinations</title>
    <style>
      body { font-family: system-ui, sans-serif; padding: 2rem; background: #f7f3ea; color: #1c1a16; }
      a { color: #0f6a5c; }
    </style>
  </head>
  <body>
    <p>${hint}</p>
    <p><a href="${htmlEscape(returnUrl)}">Continue to destination picker</a></p>
  </body>
</html>`);
        }
        const returnUrl = `${webOrigin}/?oauth=choose_destination&platform=${encodeURIComponent(finished.platform)}&session=${encodeURIComponent(finished.sessionId)}`;
        const hint = htmlEscape(finished.hint ?? "Pick a destination to finish connecting.");
        return c.html(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="refresh" content="1;url=${htmlEscape(returnUrl)}" />
    <title>Choose ${htmlEscape(finished.platform)} destination</title>
    <style>
      body { font-family: system-ui, sans-serif; padding: 2rem; background: #f7f3ea; color: #1c1a16; }
      a { color: #0f6a5c; }
    </style>
  </head>
  <body>
    <p>${hint}</p>
    <p><a href="${htmlEscape(returnUrl)}">Continue in Hootsuite-ish</a></p>
  </body>
</html>`);
      }

      const profile = finished.profile;
      await upsertConnectedAccount({
        db: c.get("db"),
        secrets: c.get("secrets"),
        profile,
      });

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

  async function upsertConnectedAccount(input: {
    db: AppDatabase;
    secrets: import("./secrets/index.js").SecretsBackend;
    profile: ConnectedProfile;
  }): Promise<void> {
    const { db, secrets, profile } = input;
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
  }

  app.get("/api/oauth/youtube/pending/:sessionId", (c) => {
    const session = getYouTubePendingSession(c.req.param("sessionId"));
    if (!session) {
      return c.json({ error: "not_found", message: "Channel session expired." }, 404);
    }
    return c.json({
      sessionId: session.id,
      platform: "youtube",
      hint: session.googleAccountHint ?? null,
      destinations: session.destinations,
    });
  });

  app.post("/api/oauth/youtube/select", async (c) => {
    const adapter = getPlatformAdapter("youtube");
    if (!adapter?.selectDestination) {
      return c.json({ error: "not_implemented" }, 501);
    }
    let body: { sessionId?: string; destinationId?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "bad_request", message: "Expected JSON body" }, 400);
    }
    if (!body.sessionId || !body.destinationId) {
      return c.json(
        { error: "bad_request", message: "sessionId and destinationId are required" },
        400,
      );
    }
    try {
      const profile = await adapter.selectDestination({
        sessionId: body.sessionId,
        destinationId: body.destinationId,
      });
      await upsertConnectedAccount({
        db: c.get("db"),
        secrets: c.get("secrets"),
        profile,
      });
      return c.json({
        ok: true,
        platform: profile.platform,
        accountId: profile.accountId,
        displayName: profile.displayName,
      });
    } catch (err) {
      return c.json(
        {
          error: "select_failed",
          message: err instanceof Error ? err.message : "Channel select failed",
        },
        400,
      );
    }
  });

  async function createPostAndJob(input: {
    db: AppDatabase;
    caption: string;
    accountId: string;
    media?: ParsedPublishBody["media"];
    mediaItems?: ParsedPublishBody["mediaItems"];
    /** When set, job stays pending until the worker claims it. */
    scheduledAt: Date | null;
  }): Promise<{ postId: string; jobId: string; account: typeof accounts.$inferSelect }> {
    const { db, caption, accountId, media, scheduledAt } = input;
    const mediaItems = input.mediaItems ?? [];

    if (!accountId) {
      throw Object.assign(new Error("accountId is required"), { status: 400 as const });
    }
    const hasPhotoUrls = Boolean(media?.photoUrls && media.photoUrls.length > 0);
    if (!caption.trim() && !media && !hasPhotoUrls && mediaItems.length === 0) {
      throw Object.assign(
        new Error("Provide caption text and/or media (image, video, or photo URLs)."),
        {
          status: 400 as const,
        },
      );
    }

    const [account] = await db.select().from(accounts).where(eq(accounts.id, accountId));
    if (!account || (account.status !== "active" && account.status !== "needs_reconnect")) {
      throw Object.assign(new Error("Connect an account first."), { status: 404 as const });
    }
    if (account.status === "needs_reconnect") {
      throw Object.assign(
        new Error("Account needs reconnect. Reconnect LinkedIn before publishing."),
        { status: 401 as const },
      );
    }

    const adapter = getPlatformAdapter(account.platform);
    if (!adapter) {
      throw Object.assign(new Error(`No publish adapter for ${account.platform}.`), {
        status: 501 as const,
      });
    }

    const hasAnyMedia =
      Boolean(media?.absolutePath) ||
      hasPhotoUrls ||
      mediaItems.length > 0;
    if (account.platform === "instagram" && !hasAnyMedia) {
      throw Object.assign(
        new Error(
          "Instagram requires image, carousel, or Reel media. Personal Instagram is not supported via the API.",
        ),
        { status: 400 as const },
      );
    }

    const now = new Date();
    const postId = newId("post");
    const jobId = newId("job");
    const dueAt = scheduledAt ?? now;
    const postStatus = scheduledAt ? "scheduled" : "publishing";
    const jobStatus = scheduledAt ? "pending" : "publishing";

    const photoUrls = media?.photoUrls?.filter(Boolean) ?? [];
    const mediaFileName =
      photoUrls.length > 0
        ? `__photo_urls__:${JSON.stringify(photoUrls)}`
        : (media?.fileName ?? null);
    const itemsForJson =
      mediaItems.length > 0
        ? mediaItems
        : media?.absolutePath
          ? [
              {
                absolutePath: media.absolutePath,
                mimeType: media.mimeType,
                fileName: media.fileName,
              },
            ]
          : [];
    await db.insert(posts).values({
      id: postId,
      caption,
      mediaPath: media?.absolutePath || itemsForJson[0]?.absolutePath || null,
      mediaMimeType: media?.mimeType ?? itemsForJson[0]?.mimeType ?? null,
      mediaFileName,
      mediaItemsJson:
        itemsForJson.length > 0
          ? JSON.stringify(
              itemsForJson.map((m) => ({
                filePath: m.absolutePath,
                mimeType: m.mimeType,
                fileName: m.fileName,
              })),
            )
          : null,
      status: postStatus,
      scheduledAt: scheduledAt,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(jobs).values({
      id: jobId,
      postId,
      accountId: account.id,
      status: jobStatus,
      attemptCount: scheduledAt ? 0 : 1,
      scheduledAt: dueAt,
      nextAttemptAt: dueAt,
      createdAt: now,
      updatedAt: now,
    });

    return { postId, jobId, account };
  }

  app.post("/api/publish", async (c) => {
    const db = c.get("db");
    const secrets = c.get("secrets");

    let parsed: ParsedPublishBody;
    try {
      parsed = await parsePublishBody(c);
    } catch (err) {
      return c.json(
        {
          error: "bad_request",
          message: err instanceof Error ? err.message : "Invalid publish body",
        },
        400,
      );
    }

    const targets = parsed.accountIds.length > 0 ? parsed.accountIds : [parsed.accountId];
    const jobIds: string[] = [];
    const results: Array<{
      accountId: string;
      status: "published" | "failed" | "skipped";
      externalPostId?: string;
      error?: string;
      jobId?: string;
      postId?: string;
    }> = [];

    for (const accountId of targets) {
      let created: Awaited<ReturnType<typeof createPostAndJob>>;
      try {
        created = await createPostAndJob({
          db,
          caption: parsed.caption,
          accountId,
          media: parsed.media,
          mediaItems: parsed.mediaItems,
          scheduledAt: null,
        });
      } catch (err) {
        results.push({
          accountId,
          status: "failed",
          error: err instanceof Error ? err.message : "Could not create publish job",
        });
        continue;
      }

      const result = await executeClaimedJob({
        db,
        secrets,
        jobId: created.jobId,
      });
      jobIds.push(created.jobId);

      if (result.status === "published") {
        results.push({
          accountId,
          status: "published",
          externalPostId: result.externalPostId,
          jobId: created.jobId,
          postId: created.postId,
        });
      } else {
        results.push({
          accountId,
          status: "failed",
          error: result.lastError,
          jobId: created.jobId,
          postId: created.postId,
        });
      }
    }

    const allOk = results.length > 0 && results.every((r) => r.status === "published");
    const first = results[0];

    if (parsed.composeShape) {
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

    if (!allOk || !first?.jobId) {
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

  app.post("/api/schedule", async (c) => {
    const db = c.get("db");

    let parsed: ParsedPublishBody;
    try {
      parsed = await parsePublishBody(c);
    } catch (err) {
      return c.json(
        {
          error: "bad_request",
          message: err instanceof Error ? err.message : "Invalid schedule body",
        },
        400,
      );
    }

    if (!parsed.scheduledAtRaw) {
      return c.json(
        {
          error: "bad_request",
          message: "scheduledAt is required (ISO-8601 UTC datetime).",
        },
        400,
      );
    }

    let scheduledAt: Date;
    try {
      scheduledAt = parseScheduledAtUtc(parsed.scheduledAtRaw);
    } catch (err) {
      return c.json(
        {
          error: "bad_request",
          message: err instanceof Error ? err.message : "Invalid scheduledAt",
        },
        400,
      );
    }

    const now = new Date();
    if (scheduledAt.getTime() < now.getTime() - 5_000) {
      return c.json(
        {
          error: "bad_request",
          message: "scheduledAt must be in the future (UTC).",
        },
        400,
      );
    }

    const targets = parsed.accountIds.length > 0 ? parsed.accountIds : [parsed.accountId];
    const createdJobs: Array<{ jobId: string; postId: string; accountId: string }> = [];
    for (const accountId of targets) {
      try {
        const created = await createPostAndJob({
          db,
          caption: parsed.caption,
          accountId,
          media: parsed.media,
          mediaItems: parsed.mediaItems,
          scheduledAt,
        });
        createdJobs.push({ jobId: created.jobId, postId: created.postId, accountId });
      } catch (err) {
        const statusCode = httpStatusFromErr(err);
        return c.json(
          {
            error: "bad_request",
            message: err instanceof Error ? err.message : "Could not create scheduled job",
          },
          statusCode,
        );
      }
    }

    // Nudge the in-process worker so near-term schedules don't wait a full poll.
    if (deps.scheduler?.getStatus().running) {
      void deps.scheduler.tick();
    }

    const first = createdJobs[0]!;
    return c.json({
      ok: true,
      jobId: first.jobId,
      postId: first.postId,
      jobIds: createdJobs.map((j) => j.jobId),
      status: "pending",
      scheduledAt: scheduledAt.toISOString(),
      message:
        "Queued. Scheduled posts publish while this app is running and this machine is awake.",
    });
  });

  // Test/ops helper: force one scheduler tick (no-op if worker not attached).
  app.post("/api/scheduler/tick", async (c) => {
    if (!deps.scheduler) {
      return c.json({ ok: false, error: "scheduler_unavailable" }, 503);
    }
    const processed = await deps.scheduler.tick();
    return c.json({ ok: true, processed, status: deps.scheduler.getStatus() });
  });

  return app;
}

function httpStatusFromErr(err: unknown): 400 | 401 | 404 | 500 | 501 {
  if (err && typeof err === "object" && "status" in err) {
    const status = (err as { status?: unknown }).status;
    if (status === 400 || status === 401 || status === 404 || status === 501) {
      return status;
    }
  }
  return 500;
}
