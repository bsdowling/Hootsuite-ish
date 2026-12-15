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

function envFlag(name: string): boolean {
  const value = process.env[name];
  return value === "1" || value === "true";
}

export function linkedInRedirectUri(): string {
  const fromEnv = process.env.LINKEDIN_REDIRECT_URI?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  return `${apiPublicOrigin()}/oauth/linkedin/callback`;
}

export function getLinkedInConfig(): LinkedInAppConfig {
  return {
    clientId: process.env.LINKEDIN_CLIENT_ID?.trim() ?? "",
    clientSecret: process.env.LINKEDIN_CLIENT_SECRET?.trim() ?? "",
    redirectUri: linkedInRedirectUri(),
    mock: envFlag("HOOTSUITE_ISH_LINKEDIN_MOCK"),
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
  return {
    clientKey: process.env.TIKTOK_CLIENT_KEY?.trim() ?? "",
    clientSecret: process.env.TIKTOK_CLIENT_SECRET?.trim() ?? "",
    redirectUri: tikTokRedirectUri(),
    mock: envFlag("HOOTSUITE_ISH_TIKTOK_MOCK"),
  };
}

export function tikTokCredentialsConfigured(config = getTikTokConfig()): boolean {
  if (config.mock) {
    return true;
  }
  return Boolean(config.clientKey && config.clientSecret);
}


export type XAppConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  mock: boolean;
};

export type YouTubeAppConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  mock: boolean;
};

export function xRedirectUri(): string {
  const fromEnv = process.env.X_REDIRECT_URI?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  return `${apiPublicOrigin()}/oauth/x/callback`;
}

export function getXConfig(): XAppConfig {
  return {
    clientId: process.env.X_CLIENT_ID?.trim() ?? "",
    clientSecret: process.env.X_CLIENT_SECRET?.trim() ?? "",
    redirectUri: xRedirectUri(),
    mock: envFlag("HOOTSUITE_ISH_X_MOCK"),
  };
}

export function xCredentialsConfigured(config = getXConfig()): boolean {
  if (config.mock) {
    return true;
  }
  return Boolean(config.clientId);
}

export function youTubeRedirectUri(): string {
  const fromEnv = process.env.YOUTUBE_REDIRECT_URI?.trim() ?? process.env.GOOGLE_REDIRECT_URI?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  return `${apiPublicOrigin()}/oauth/youtube/callback`;
}

export function getYouTubeConfig(): YouTubeAppConfig {
  return {
    clientId:
      process.env.YOUTUBE_CLIENT_ID?.trim() ??
      process.env.GOOGLE_CLIENT_ID?.trim() ??
      "",
    clientSecret:
      process.env.YOUTUBE_CLIENT_SECRET?.trim() ??
      process.env.GOOGLE_CLIENT_SECRET?.trim() ??
      "",
    redirectUri: youTubeRedirectUri(),
    mock: envFlag("HOOTSUITE_ISH_YOUTUBE_MOCK"),
  };
}

export function youTubeCredentialsConfigured(config = getYouTubeConfig()): boolean {
  if (config.mock) {
    return true;
  }
  return Boolean(config.clientId && config.clientSecret);
}


export type MetaAppConfig = {
  appId: string;
  appSecret: string;
  redirectUri: string;
  graphVersion: string;
  mock: boolean;
};

export function metaRedirectUri(): string {
  const fromEnv = process.env.META_REDIRECT_URI?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  return `${apiPublicOrigin()}/oauth/facebook/callback`;
}

export function getMetaConfig(): MetaAppConfig {
  return {
    appId: process.env.META_APP_ID?.trim() ?? "",
    appSecret: process.env.META_APP_SECRET?.trim() ?? "",
    redirectUri: metaRedirectUri(),
    graphVersion: (process.env.META_GRAPH_VERSION?.trim() || "v21.0").replace(/^\/*/, ""),
    mock: envFlag("HOOTSUITE_ISH_META_MOCK"),
  };
}

export function metaCredentialsConfigured(config = getMetaConfig()): boolean {
  if (config.mock) {
    return true;
  }
  return Boolean(config.appId && config.appSecret);
}
