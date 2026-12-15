import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { XAppConfig } from "../../config.js";

const X_AUTH_URL = "https://twitter.com/i/oauth2/authorize";
const X_TOKEN_URL = "https://api.twitter.com/2/oauth2/token";
const X_USERS_ME_URL = "https://api.twitter.com/2/users/me";
const X_TWEETS_URL = "https://api.twitter.com/2/tweets";
const X_MEDIA_UPLOAD_URL = "https://api.x.com/2/media/upload";

/**
 * OAuth 2.0 user scopes for tweet + media write.
 * Posting requires a paid X API tier — free apps cannot reliably create tweets.
 */
export const X_SCOPES = [
  "tweet.read",
  "tweet.write",
  "users.read",
  "offline.access",
  "media.write",
] as const;

export type XTokenResponse = {
  access_token: string;
  token_type?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
};

export type XUser = {
  id: string;
  name: string;
  username: string;
};

async function readErrorBody(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 2000);
  } catch {
    return "(unreadable body)";
  }
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function buildXAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    scope: X_SCOPES.join(" "),
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
  });
  return `${X_AUTH_URL}?${params.toString()}`;
}

function basicAuthHeader(clientId: string, clientSecret: string): string | undefined {
  if (!clientSecret) {
    return undefined;
  }
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
}

export async function exchangeXCode(input: {
  config: XAppConfig;
  code: string;
  codeVerifier: string;
}): Promise<XTokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.config.redirectUri,
    code_verifier: input.codeVerifier,
    client_id: input.config.clientId,
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
  };
  const basic = basicAuthHeader(input.config.clientId, input.config.clientSecret);
  if (basic) {
    headers.Authorization = basic;
  }

  const res = await fetch(X_TOKEN_URL, { method: "POST", headers, body });
  if (!res.ok) {
    throw new Error(`X token exchange failed (${res.status}): ${await readErrorBody(res)}`);
  }
  return (await res.json()) as XTokenResponse;
}

export async function fetchXUser(accessToken: string): Promise<XUser> {
  const res = await fetch(`${X_USERS_ME_URL}?user.fields=name,username`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`X users/me failed (${res.status}): ${await readErrorBody(res)}`);
  }
  const json = (await res.json()) as { data: XUser };
  return json.data;
}

function mediaCategory(mimeType: string): "tweet_image" | "tweet_video" | "tweet_gif" {
  const lower = mimeType.toLowerCase();
  if (lower === "image/gif") {
    return "tweet_gif";
  }
  if (lower.startsWith("video/")) {
    return "tweet_video";
  }
  return "tweet_image";
}

/**
 * Upload one media file via X API v2 simple multipart upload.
 * Videos larger than a few MB may need chunked upload in a follow-up;
 * this path is enough for typical local publish sizes.
 */
export async function uploadXMedia(input: {
  accessToken: string;
  filePath: string;
  mimeType: string;
  fileName: string;
}): Promise<string> {
  const bytes = readFileSync(input.filePath);
  const form = new FormData();
  form.set("media_category", mediaCategory(input.mimeType));
  form.set(
    "media",
    new File([new Uint8Array(bytes)], input.fileName || "media", {
      type: input.mimeType || "application/octet-stream",
    }),
  );

  const res = await fetch(X_MEDIA_UPLOAD_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${input.accessToken}` },
    body: form,
  });
  if (!res.ok) {
    throw new Error(`X media upload failed (${res.status}): ${await readErrorBody(res)}`);
  }
  const json = (await res.json()) as {
    data?: { id?: string; media_id_string?: string };
    media_id_string?: string;
    id?: string;
  };
  const id =
    json.data?.id ?? json.data?.media_id_string ?? json.media_id_string ?? json.id;
  if (!id) {
    throw new Error(`X media upload returned no media id: ${JSON.stringify(json).slice(0, 500)}`);
  }
  return String(id);
}

export async function createXTweet(input: {
  accessToken: string;
  text: string;
  mediaIds?: string[];
}): Promise<{ id: string }> {
  const payload: Record<string, unknown> = {
    text: input.text,
  };
  if (input.mediaIds && input.mediaIds.length > 0) {
    payload.media = { media_ids: input.mediaIds };
  }

  const res = await fetch(X_TWEETS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`X tweet create failed (${res.status}): ${await readErrorBody(res)}`);
  }
  const json = (await res.json()) as { data: { id: string } };
  return { id: json.data.id };
}
