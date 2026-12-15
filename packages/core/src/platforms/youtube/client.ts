import { readFileSync, statSync } from "node:fs";
import type { YouTubeAppConfig } from "../../config.js";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const YOUTUBE_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels";
const YOUTUBE_UPLOAD_URL =
  "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status";

export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
] as const;

export type GoogleTokenResponse = {
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
};

export type YouTubeChannel = {
  id: string;
  title: string;
};

async function readErrorBody(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 2000);
  } catch {
    return "(unreadable body)";
  }
}

export function buildYouTubeAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    include_granted_scopes: "true",
    prompt: "consent select_account",
    state: input.state,
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export async function exchangeYouTubeCode(input: {
  config: YouTubeAppConfig;
  code: string;
}): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.config.redirectUri,
    client_id: input.config.clientId,
    client_secret: input.config.clientSecret,
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new Error(
      `YouTube/Google token exchange failed (${res.status}): ${await readErrorBody(res)}`,
    );
  }
  return (await res.json()) as GoogleTokenResponse;
}

export async function listYouTubeChannels(accessToken: string): Promise<YouTubeChannel[]> {
  const url = new URL(YOUTUBE_CHANNELS_URL);
  url.searchParams.set("part", "snippet");
  url.searchParams.set("mine", "true");
  url.searchParams.set("maxResults", "50");

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(
      `YouTube channels.list failed (${res.status}): ${await readErrorBody(res)}`,
    );
  }
  const json = (await res.json()) as {
    items?: Array<{ id: string; snippet?: { title?: string } }>;
  };
  return (json.items ?? []).map((item) => ({
    id: item.id,
    title: item.snippet?.title?.trim() || item.id,
  }));
}

export async function uploadYouTubeVideo(input: {
  accessToken: string;
  filePath: string;
  mimeType: string;
  title: string;
  description: string;
}): Promise<{ id: string }> {
  const stats = statSync(input.filePath);
  const metadata = {
    snippet: {
      title: input.title.slice(0, 100) || "Untitled",
      description: input.description,
    },
    status: {
      privacyStatus: "private",
      selfDeclaredMadeForKids: false,
    },
  };

  const initRes = await fetch(YOUTUBE_UPLOAD_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Length": String(stats.size),
      "X-Upload-Content-Type": input.mimeType || "video/*",
    },
    body: JSON.stringify(metadata),
  });
  if (!initRes.ok) {
    throw new Error(
      `YouTube resumable init failed (${initRes.status}): ${await readErrorBody(initRes)}`,
    );
  }
  const uploadUrl = initRes.headers.get("location") ?? initRes.headers.get("Location");
  if (!uploadUrl) {
    throw new Error("YouTube resumable init did not return a Location upload URL.");
  }

  const bytes = readFileSync(input.filePath);
  const putRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Length": String(stats.size),
      "Content-Type": input.mimeType || "video/*",
    },
    body: bytes,
  });

  if (!putRes.ok) {
    throw new Error(
      `YouTube video upload failed (${putRes.status}): ${await readErrorBody(putRes)}`,
    );
  }
  const json = (await putRes.json()) as { id?: string };
  if (!json.id) {
    throw new Error(`YouTube upload returned no video id: ${JSON.stringify(json).slice(0, 500)}`);
  }
  return { id: json.id };
}
