import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Monorepo root (…/Hootsuite-ish), regardless of cwd when the API starts. */
export function monorepoRoot(): string {
  // packages/core/src/paths.ts → ../../../
  const here = fileURLToPath(new URL(".", import.meta.url));
  return resolve(here, "../../..");
}

export function defaultDataDir(): string {
  if (process.env.HOOTSUITE_ISH_DATA_DIR) {
    return resolve(process.env.HOOTSUITE_ISH_DATA_DIR);
  }
  return resolve(monorepoRoot(), "data");
}

export function defaultDbPath(): string {
  if (process.env.HOOTSUITE_ISH_DB_PATH) {
    return resolve(process.env.HOOTSUITE_ISH_DB_PATH);
  }
  return resolve(defaultDataDir(), "app.db");
}
