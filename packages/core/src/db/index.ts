import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as schema from "./schema.js";

export * from "./schema.js";

export type AppDatabase = ReturnType<typeof createDb>["db"];

function resolveDbPath(): string {
  const fromEnv = process.env.HOOTSUITE_ISH_DB_PATH;
  if (fromEnv) {
    return resolve(fromEnv);
  }
  // Default: <repo>/data/app.db when run from packages/core or monorepo root
  return resolve(process.cwd(), "data", "app.db");
}

function columnExists(
  sqlite: Database.Database,
  table: string,
  column: string,
): boolean {
  const rows = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string;
  }>;
  return rows.some((row) => row.name === column);
}

function migrate(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY NOT NULL,
      platform TEXT NOT NULL,
      account_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      token_ref TEXT NOT NULL,
      scopes TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      media_path TEXT,
      media_mime_type TEXT,
      media_file_name TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      scheduled_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY NOT NULL,
      post_id TEXT NOT NULL REFERENCES posts(id),
      account_id TEXT NOT NULL REFERENCES accounts(id),
      status TEXT NOT NULL DEFAULT 'pending',
      attempt_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      error_kind TEXT,
      external_post_id TEXT,
      scheduled_at INTEGER,
      next_attempt_at INTEGER,
      published_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  // Additive migrations for DBs created by the scaffold.
  if (!columnExists(sqlite, "posts", "media_path")) {
    sqlite.exec(`ALTER TABLE posts ADD COLUMN media_path TEXT`);
  }
  if (!columnExists(sqlite, "posts", "media_mime_type")) {
    sqlite.exec(`ALTER TABLE posts ADD COLUMN media_mime_type TEXT`);
  }
  if (!columnExists(sqlite, "posts", "media_file_name")) {
    sqlite.exec(`ALTER TABLE posts ADD COLUMN media_file_name TEXT`);
  }
  if (!columnExists(sqlite, "jobs", "external_post_id")) {
    sqlite.exec(`ALTER TABLE jobs ADD COLUMN external_post_id TEXT`);
  }
  if (!columnExists(sqlite, "jobs", "error_kind")) {
    sqlite.exec(`ALTER TABLE jobs ADD COLUMN error_kind TEXT`);
  }
  if (!columnExists(sqlite, "jobs", "scheduled_at")) {
    sqlite.exec(`ALTER TABLE jobs ADD COLUMN scheduled_at INTEGER`);
  }
  if (!columnExists(sqlite, "jobs", "next_attempt_at")) {
    sqlite.exec(`ALTER TABLE jobs ADD COLUMN next_attempt_at INTEGER`);
  }
  if (!columnExists(sqlite, "posts", "title")) {
    sqlite.exec(`ALTER TABLE posts ADD COLUMN title TEXT`);
  }
  if (!columnExists(sqlite, "posts", "media_items_json")) {
    sqlite.exec(`ALTER TABLE posts ADD COLUMN media_items_json TEXT`);
  }
  if (!columnExists(sqlite, "accounts", "destination_kind")) {
    sqlite.exec(`ALTER TABLE accounts ADD COLUMN destination_kind TEXT`);
  }
  if (!columnExists(sqlite, "accounts", "meta_user_id")) {
    sqlite.exec(`ALTER TABLE accounts ADD COLUMN meta_user_id TEXT`);
  }

}

export function createDb(dbPath = resolveDbPath()) {
  mkdirSync(dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  migrate(sqlite);
  const db = drizzle(sqlite, { schema });
  return { db, sqlite, dbPath };
}
