import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Connected social accounts. OAuth tokens are NOT stored here —
 * only a `tokenRef` pointing at the encrypted secrets store / keychain.
 */
export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  platform: text("platform").notNull(),
  accountId: text("account_id").notNull(),
  displayName: text("display_name").notNull(),
  tokenRef: text("token_ref").notNull(),
  scopes: text("scopes"),
  status: text("status").notNull().default("active"),
  /** Meta destination: page | personal | instagram (null for other networks). */
  destinationKind: text("destination_kind"),
  /** Meta Facebook user id that owns this Page/IG/personal destination. */
  metaUserId: text("meta_user_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

/** Draft / scheduled / published posts. */
export const posts = sqliteTable("posts", {
  id: text("id").primaryKey(),
  caption: text("caption").notNull().default(""),
  /** Optional title (YouTube); caption remains the description / post body. */
  title: text("title"),
  /** Absolute path to primary local media; null for text-only. */
  mediaPath: text("media_path"),
  mediaMimeType: text("media_mime_type"),
  mediaFileName: text("media_file_name"),
  /** JSON array of { filePath, mimeType, fileName } for multi-image / video. */
  mediaItemsJson: text("media_items_json"),
  status: text("status").notNull().default("draft"),
  scheduledAt: integer("scheduled_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

/** Per-destination publish jobs (one row per account target). */
export const jobs = sqliteTable("jobs", {
  id: text("id").primaryKey(),
  postId: text("post_id")
    .notNull()
    .references(() => posts.id),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id),
  /** pending → publishing → published | failed */
  status: text("status").notNull().default("pending"),
  attemptCount: integer("attempt_count").notNull().default(0),
  lastError: text("last_error"),
  /** auth | transient | permanent — drives retry vs reconnect UI. */
  errorKind: text("error_kind"),
  /** Platform post id / URN when publish succeeds. */
  externalPostId: text("external_post_id"),
  /** First due time in UTC (ms). */
  scheduledAt: integer("scheduled_at", { mode: "timestamp_ms" }),
  /** Next poll/claim time in UTC (ms); equals scheduledAt until a retry backoff. */
  nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" }),
  publishedAt: integer("published_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
