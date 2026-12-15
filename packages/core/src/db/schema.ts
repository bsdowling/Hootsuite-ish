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
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

/** Draft / scheduled / published posts. */
export const posts = sqliteTable("posts", {
  id: text("id").primaryKey(),
  caption: text("caption").notNull().default(""),
  /** Absolute path to a single local image (M1); null for text-only. */
  mediaPath: text("media_path"),
  mediaMimeType: text("media_mime_type"),
  mediaFileName: text("media_file_name"),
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
  status: text("status").notNull().default("pending"),
  attemptCount: integer("attempt_count").notNull().default(0),
  lastError: text("last_error"),
  /** Platform post id / URN when publish succeeds. */
  externalPostId: text("external_post_id"),
  publishedAt: integer("published_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
