import { and, eq, ne } from "drizzle-orm";
import type { AppDatabase } from "../db/index.js";
import { accounts, jobs, posts } from "../db/schema.js";
import { getPlatformAdapter } from "../platforms/registry.js";
import type { SecretsBackend } from "../secrets/index.js";
import {
  classifyPublishFailure,
  computeBackoffMs,
  MAX_PUBLISH_ATTEMPTS,
  PublishError,
} from "./errors.js";

export type ExecuteJobResult =
  | {
      status: "published";
      externalPostId: string;
      attemptCount: number;
    }
  | {
      status: "pending";
      attemptCount: number;
      nextAttemptAt: Date;
      lastError: string;
      errorKind: "transient";
    }
  | {
      status: "failed";
      attemptCount: number;
      lastError: string;
      errorKind: "auth" | "transient" | "permanent";
      reconnectHint: boolean;
    };

async function syncPostStatusFromJobs(db: AppDatabase, postId: string): Promise<void> {
  const siblings = await db.select().from(jobs).where(eq(jobs.postId, postId));
  if (siblings.length === 0) {
    return;
  }

  const now = new Date();
  const allPublished = siblings.every((row) => row.status === "published");
  const anyInFlight = siblings.some(
    (row) => row.status === "pending" || row.status === "publishing",
  );
  const anyFailed = siblings.some((row) => row.status === "failed");
  const waitingForSchedule = siblings.every(
    (row) => row.status === "pending" && row.attemptCount === 0,
  );

  let status: string;
  if (allPublished) {
    status = "published";
  } else if (anyInFlight) {
    status = waitingForSchedule ? "scheduled" : "publishing";
  } else if (anyFailed) {
    status = siblings.some((row) => row.status === "published") ? "partial" : "failed";
  } else {
    status = "draft";
  }

  await db.update(posts).set({ status, updatedAt: now }).where(eq(posts.id, postId));
}

/**
 * Run one publish job through the same platform adapter path as publish-now.
 * Caller must have already claimed the job (status=publishing, attemptCount bumped).
 */
export async function executeClaimedJob(input: {
  db: AppDatabase;
  secrets: SecretsBackend;
  jobId: string;
}): Promise<ExecuteJobResult> {
  const { db, secrets, jobId } = input;
  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
  if (!job) {
    throw new Error(`Job not found: ${jobId}`);
  }

  const [post] = await db.select().from(posts).where(eq(posts.id, job.postId));
  if (!post) {
    throw new Error(`Post not found for job ${jobId}`);
  }

  const [account] = await db.select().from(accounts).where(eq(accounts.id, job.accountId));
  if (!account || account.status !== "active") {
    return failJob({
      db,
      job,
      postId: post.id,
      err: new PublishError(
        "Account missing or inactive. Reconnect the account and try again.",
        "auth",
        { reconnectHint: true },
      ),
    });
  }

  const adapter = getPlatformAdapter(account.platform);
  if (!adapter) {
    return failJob({
      db,
      job,
      postId: post.id,
      err: new PublishError(
        `No publish adapter for ${account.platform}.`,
        "permanent",
      ),
    });
  }

  const token = await secrets.get(account.tokenRef);
  if (!token?.accessToken) {
    await db
      .update(accounts)
      .set({ status: "needs_reconnect", updatedAt: new Date() })
      .where(eq(accounts.id, account.id));
    return failJob({
      db,
      job,
      postId: post.id,
      err: new PublishError(
        "Stored token missing. Reconnect the account and try again.",
        "auth",
        { reconnectHint: true },
      ),
    });
  }

  try {
    let photoUrls: string[] | undefined;
    if (post.mediaFileName?.startsWith("__photo_urls__:")) {
      try {
        const parsed = JSON.parse(post.mediaFileName.slice("__photo_urls__:".length)) as unknown;
        if (Array.isArray(parsed)) {
          photoUrls = parsed.map(String).filter(Boolean);
        }
      } catch {
        photoUrls = undefined;
      }
    }

    let mediaItems:
      | Array<{ filePath: string; mimeType: string; fileName: string }>
      | undefined;
    if (post.mediaItemsJson) {
      try {
        const parsed = JSON.parse(post.mediaItemsJson) as unknown;
        if (Array.isArray(parsed)) {
          mediaItems = parsed
            .map((item) => {
              const row = item as {
                filePath?: string;
                mimeType?: string;
                fileName?: string;
              };
              if (!row.filePath || !row.mimeType) {
                return null;
              }
              return {
                filePath: row.filePath,
                mimeType: row.mimeType,
                fileName: row.fileName ?? "media",
              };
            })
            .filter((item): item is { filePath: string; mimeType: string; fileName: string } =>
              Boolean(item),
            );
        }
      } catch {
        mediaItems = undefined;
      }
    }

    const hasFile = Boolean(post.mediaPath && post.mediaMimeType);
    const hasPhotoUrls = Boolean(photoUrls && photoUrls.length > 0);
    const raw = (token.raw ?? {}) as {
      destinationKind?: "page" | "personal" | "instagram";
      pageId?: string;
      metaUserId?: string;
    };
    const result = await adapter.publish({
      caption: post.caption,
      title: post.title ?? undefined,
      externalAccountId: account.accountId,
      accessToken: token.accessToken,
      media:
        hasFile || hasPhotoUrls
          ? {
              filePath: post.mediaPath || "",
              mimeType: post.mediaMimeType || "application/x-photo-urls",
              fileName: hasPhotoUrls
                ? photoUrls!.length > 1
                  ? `carousel-${photoUrls!.length}.jpg`
                  : "photo.jpg"
                : (post.mediaFileName ?? "image"),
              photoUrls,
            }
          : undefined,
      mediaItems: mediaItems && mediaItems.length > 0 ? mediaItems : undefined,
      meta: {
        destinationKind:
          (account.destinationKind as "page" | "personal" | "instagram" | null) ??
          raw.destinationKind,
        pageId: raw.pageId,
        metaUserId: account.metaUserId ?? raw.metaUserId,
      },
    });

    const publishedAt = new Date();
    await db
      .update(jobs)
      .set({
        status: "published",
        externalPostId: result.externalPostId,
        publishedAt,
        lastError: null,
        errorKind: null,
        updatedAt: publishedAt,
      })
      .where(eq(jobs.id, job.id));
    await syncPostStatusFromJobs(db, post.id);

    return {
      status: "published",
      externalPostId: result.externalPostId,
      attemptCount: job.attemptCount,
    };
  } catch (err) {
    return failJob({ db, job, postId: post.id, err });
  }
}

async function failJob(input: {
  db: AppDatabase;
  job: typeof jobs.$inferSelect;
  postId: string;
  err: unknown;
}): Promise<ExecuteJobResult> {
  const { db, job, postId, err } = input;
  const classified = classifyPublishFailure(err);
  const now = new Date();

  if (classified.kind === "auth") {
    await db
      .update(accounts)
      .set({ status: "needs_reconnect", updatedAt: now })
      .where(
        and(eq(accounts.id, job.accountId), ne(accounts.status, "needs_reconnect")),
      );
  }

  const canRetry =
    classified.kind === "transient" && job.attemptCount < MAX_PUBLISH_ATTEMPTS;

  if (canRetry) {
    const nextAttemptAt = new Date(now.getTime() + computeBackoffMs(job.attemptCount));
    await db
      .update(jobs)
      .set({
        status: "pending",
        lastError: classified.message,
        errorKind: "transient",
        nextAttemptAt,
        updatedAt: now,
      })
      .where(eq(jobs.id, job.id));
    await syncPostStatusFromJobs(db, postId);
    return {
      status: "pending",
      attemptCount: job.attemptCount,
      nextAttemptAt,
      lastError: classified.message,
      errorKind: "transient",
    };
  }

  await db
    .update(jobs)
    .set({
      status: "failed",
      lastError: classified.message,
      errorKind: classified.kind,
      nextAttemptAt: null,
      updatedAt: now,
    })
    .where(eq(jobs.id, job.id));
  await syncPostStatusFromJobs(db, postId);

  return {
    status: "failed",
    attemptCount: job.attemptCount,
    lastError: classified.message,
    errorKind: classified.kind,
    reconnectHint: classified.reconnectHint,
  };
}

/** Claim a pending job for publishing (single-writer optimistic claim). */
export async function claimJob(
  db: AppDatabase,
  jobId: string,
): Promise<{ claimed: boolean; attemptCount: number }> {
  const now = new Date();
  const [existing] = await db.select().from(jobs).where(eq(jobs.id, jobId));
  if (!existing || existing.status !== "pending") {
    return { claimed: false, attemptCount: existing?.attemptCount ?? 0 };
  }

  const nextAttempt = existing.attemptCount + 1;
  await db
    .update(jobs)
    .set({
      status: "publishing",
      attemptCount: nextAttempt,
      updatedAt: now,
    })
    .where(and(eq(jobs.id, jobId), eq(jobs.status, "pending")));

  const [claimed] = await db.select().from(jobs).where(eq(jobs.id, jobId));
  if (!claimed || claimed.status !== "publishing" || claimed.attemptCount !== nextAttempt) {
    return { claimed: false, attemptCount: existing.attemptCount };
  }

  await db
    .update(posts)
    .set({ status: "publishing", updatedAt: now })
    .where(eq(posts.id, claimed.postId));

  return { claimed: true, attemptCount: claimed.attemptCount };
}
