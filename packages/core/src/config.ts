import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { monorepoRoot } from "./paths.js";

/**
 * Load key=value pairs from a local `.env` (gitignored) into `process.env`
 * without overwriting values already set in the shell.
 */
export function loadLocalEnvFile(filePath = join(monorepoRoot(), ".env")): void {
  if (!existsSync(filePath)) {
    return;
  }
  const text = readFileSync(filePath, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const eq = line.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export type LinkedInAppConfig = {
  clientId: string;
  clientSecret: string;
  /** Exact redirect URI registered on the LinkedIn developer app. */
  redirectUri: string;
  /** When true, OAuth + publish use an in-process mock (no LinkedIn network). */
  mock: boolean;
};

export function apiListenPort(): number {
  return Number(process.env.HOOTSUITE_ISH_API_PORT ?? process.env.PORT ?? 8787);
}

export function apiPublicOrigin(): string {
  const fromEnv = process.env.HOOTSUITE_ISH_API_ORIGIN?.trim();
  if (fromEnv) {
    return fromEnv.replace(/\/$/, "");
  }
  return `http://127.0.0.1:${apiListenPort()}`;
}

export function webAppOrigin(): string {
  return (
    process.env.HOOTSUITE_ISH_WEB_ORIGIN?.trim().replace(/\/$/, "") ??
    "http://127.0.0.1:5173"
  );
}

export function linkedInRedirectUri(): string {
  const fromEnv = process.env.LINKEDIN_REDIRECT_URI?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  return `${apiPublicOrigin()}/oauth/linkedin/callback`;
}

export function getLinkedInConfig(): LinkedInAppConfig {
  const mock =
    process.env.HOOTSUITE_ISH_LINKEDIN_MOCK === "1" ||
    process.env.HOOTSUITE_ISH_LINKEDIN_MOCK === "true";
  return {
    clientId: process.env.LINKEDIN_CLIENT_ID?.trim() ?? "",
    clientSecret: process.env.LINKEDIN_CLIENT_SECRET?.trim() ?? "",
    redirectUri: linkedInRedirectUri(),
    mock,
  };
}

export function linkedInCredentialsConfigured(config = getLinkedInConfig()): boolean {
  if (config.mock) {
    return true;
  }
  return Boolean(config.clientId && config.clientSecret);
}


export type TikTokAppConfig = {
  clientKey: string;
  clientSecret: string;
  /** Exact redirect URI registered on the TikTok Login Kit product. */
  redirectUri: string;
  /** When true, OAuth + publish use an in-process mock (no TikTok network). */
  mock: boolean;
};

export function tikTokRedirectUri(): string {
  const fromEnv = process.env.TIKTOK_REDIRECT_URI?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  return `${apiPublicOrigin()}/oauth/tiktok/callback`;
}

export function getTikTokConfig(): TikTokAppConfig {
  const mock =
    process.env.HOOTSUITE_ISH_TIKTOK_MOCK === "1" ||
    process.env.HOOTSUITE_ISH_TIKTOK_MOCK === "true";
  return {
    clientKey: process.env.TIKTOK_CLIENT_KEY?.trim() ?? "",
    clientSecret: process.env.TIKTOK_CLIENT_SECRET?.trim() ?? "",
    redirectUri: tikTokRedirectUri(),
    mock,
  };
}

export function tikTokCredentialsConfigured(config = getTikTokConfig()): boolean {
  if (config.mock) {
    return true;
  }
  return Boolean(config.clientKey && config.clientSecret);
}
