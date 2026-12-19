import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import type { Hono } from "hono";
import type { AppEnv } from "./app.js";

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function isApiPath(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/oauth" ||
    pathname.startsWith("/oauth/")
  );
}

function safeFile(distDir: string, relativePath: string): string | null {
  const distRoot = resolve(distDir);
  const candidate = resolve(distRoot, relativePath);
  if (candidate !== distRoot && !candidate.startsWith(distRoot + sep)) {
    return null;
  }
  if (!existsSync(candidate) || !statSync(candidate).isFile()) {
    return null;
  }
  return candidate;
}

/** Serve the built Vite UI from the local API (desktop single-origin launch). */
export function attachWebUi(app: Hono<AppEnv>, distDir: string): void {
  const indexPath = join(distDir, "index.html");

  app.on(["GET", "HEAD"], "*", (c, next) => {
    const pathname = decodeURIComponent(new URL(c.req.url).pathname);
    if (isApiPath(pathname)) {
      return next();
    }

    if (!existsSync(indexPath)) {
      return c.text(
        "Hootsuite-ish UI is not built yet. The desktop launcher builds it on first open.",
        503,
      );
    }

    const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const filePath = safeFile(distDir, relative) ?? indexPath;
    const body = readFileSync(filePath);
    const type = MIME_TYPES[extname(filePath)] ?? "application/octet-stream";
    return c.body(body, 200, { "Content-Type": type });
  });
}
