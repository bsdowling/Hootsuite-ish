import { readFileSync, statSync } from "node:fs";
import type { TikTokAppConfig } from "../../config.js";

const TIKTOK_AUTH_URL = "https://www.tiktok.com/v2/auth/authorize/";
const TIKTOK_TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const TIKTOK_USER_INFO_URL = "https://open.tiktokapis.com/v2/user/info/";
const TIKTOK_CREATOR_INFO_URL =
  "https://open.tiktokapis.com/v2/post/publish/creator_info/query/";
const TIKTOK_VIDEO_INIT_URL =
  "https://open.tiktokapis.com/v2/post/publish/video/init/";
const TIKTOK_PHOTO_INIT_URL =
  "https://open.tiktokapis.com/v2/post/publish/content/init/";
const TIKTOK_STATUS_URL =
  "https://open.tiktokapis.com/v2/post/publish/status/fetch/";

/**
 * Login Kit + Content Posting (Direct Post).
 * `video.publish` is required for direct publish; `user.info.basic` for profile.
 */
export const TIKTOK_SCOPES = ["user.info.basic", "video.publish"] as const;

export type TikTokTokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  refresh_expires_in?: number;
  open_id: string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
};

export type TikTokUserInfo = {
  open_id: string;
  union_id?: string;
  avatar_url?: string;
  display_name?: string;
};

export type TikTokCreatorInfo = {
  creator_avatar_url?: string;
  creator_username?: string;
  creator_nickname?: string;
  privacy_level_options?: string[];
  comment_disabled?: boolean;
  duet_disabled?: boolean;
  stitch_disabled?: boolean;
  max_video_post_duration_sec?: number;
};

type TikTokApiEnvelope<T> = {
  data?: T;
  error?: { code?: string; message?: string; log_id?: string };
};

async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = await res.text();
    return text.slice(0, 2000);
  } catch {
    return "(unreadable body)";
  }
}

function assertTikTokOk<T>(
  envelope: TikTokApiEnvelope<T>,
  context: string,
): T {
  const code = envelope.error?.code;
  if (code && code !== "ok") {
    throw new Error(
      `${context} failed (${code}): ${envelope.error?.message ?? "unknown"}`,
    );
  }
  if (!envelope.data) {
    throw new Error(`${context} returned no data`);
  }
  return envelope.data;
}

export function buildTikTokAuthorizeUrl(input: {
  clientKey: string;
  redirectUri: string;
  state: string;
  /** Force consent UI so a second creator login is not silently reused. */
  disableAutoAuth?: boolean;
}): string {
  const params = new URLSearchParams({
    client_key: input.clientKey,
    response_type: "code",
    scope: TIKTOK_SCOPES.join(","),
    redirect_uri: input.redirectUri,
    state: input.state,
  });
  if (input.disableAutoAuth !== false) {
    params.set("disable_auto_auth", "1");
  }
  return `${TIKTOK_AUTH_URL}?${params.toString()}`;
}

export async function exchangeTikTokCode(input: {
  config: TikTokAppConfig;
  code: string;
}): Promise<TikTokTokenResponse> {
  const body = new URLSearchParams({
    client_key: input.config.clientKey,
    client_secret: input.config.clientSecret,
    code: input.code,
    grant_type: "authorization_code",
    redirect_uri: input.config.redirectUri,
  });

  const res = await fetch(TIKTOK_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Cache-Control": "no-cache",
    },
    body,
  });
  const rawText = await res.text();
  let json: TikTokTokenResponse;
  try {
    json = JSON.parse(rawText) as TikTokTokenResponse;
  } catch {
    throw new Error(
      `TikTok token exchange failed (${res.status}): ${rawText.slice(0, 2000)}`,
    );
  }
  if (!res.ok || json.error || !json.access_token) {
    throw new Error(
      `TikTok token exchange failed (${res.status}): ${
        json.error_description ?? json.error ?? rawText.slice(0, 2000)
      }`,
    );
  }
  return json;
}

export async function fetchTikTokUserInfo(
  accessToken: string,
): Promise<TikTokUserInfo> {
  const fields = "open_id,union_id,avatar_url,display_name";
  const res = await fetch(
    `${TIKTOK_USER_INFO_URL}?fields=${encodeURIComponent(fields)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok) {
    throw new Error(
      `TikTok user info failed (${res.status}): ${await readErrorBody(res)}`,
    );
  }
  const envelope = (await res.json()) as TikTokApiEnvelope<{
    user: TikTokUserInfo;
  }>;
  const data = assertTikTokOk(envelope, "TikTok user info");
  return data.user;
}

export async function queryTikTokCreatorInfo(
  accessToken: string,
): Promise<TikTokCreatorInfo> {
  const res = await fetch(TIKTOK_CREATOR_INFO_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: "{}",
  });
  if (!res.ok) {
    throw new Error(
      `TikTok creator info failed (${res.status}): ${await readErrorBody(res)}`,
    );
  }
  const envelope = (await res.json()) as TikTokApiEnvelope<TikTokCreatorInfo>;
  return assertTikTokOk(envelope, "TikTok creator info");
}

/** Prefer SELF_ONLY until Content Posting audit passes (unaudited apps force private). */
export function pickTikTokPrivacyLevel(options: string[] | undefined): string {
  const list = options?.length ? options : ["SELF_ONLY"];
  if (list.includes("SELF_ONLY")) {
    return "SELF_ONLY";
  }
  return list[0]!;
}

export async function createTikTokVideoPost(input: {
  accessToken: string;
  title: string;
  filePath: string;
  mimeType: string;
  privacyLevel?: string;
}): Promise<{ publishId: string; uploadUrl?: string }> {
  const creator = await queryTikTokCreatorInfo(input.accessToken);
  const privacyLevel =
    input.privacyLevel ?? pickTikTokPrivacyLevel(creator.privacy_level_options);
  const videoSize = statSync(input.filePath).size;
  const chunkSize = videoSize;
  const totalChunkCount = 1;

  const initRes = await fetch(TIKTOK_VIDEO_INIT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({
      post_info: {
        title: input.title.slice(0, 2200),
        privacy_level: privacyLevel,
        disable_duet: false,
        disable_comment: false,
        disable_stitch: false,
        video_cover_timestamp_ms: 1000,
      },
      source_info: {
        source: "FILE_UPLOAD",
        video_size: videoSize,
        chunk_size: chunkSize,
        total_chunk_count: totalChunkCount,
      },
    }),
  });
  if (!initRes.ok) {
    throw new Error(
      `TikTok video init failed (${initRes.status}): ${await readErrorBody(initRes)}`,
    );
  }
  const initEnvelope = (await initRes.json()) as TikTokApiEnvelope<{
    publish_id: string;
    upload_url?: string;
  }>;
  const initData = assertTikTokOk(initEnvelope, "TikTok video init");
  if (!initData.upload_url) {
    throw new Error("TikTok video init did not return upload_url");
  }

  const bytes = readFileSync(input.filePath);
  const end = Math.max(bytes.length - 1, 0);
  const uploadRes = await fetch(initData.upload_url, {
    method: "PUT",
    headers: {
      "Content-Type": input.mimeType || "video/mp4",
      "Content-Length": String(bytes.length),
      "Content-Range": `bytes 0-${end}/${bytes.length}`,
    },
    body: bytes,
  });
  if (!uploadRes.ok) {
    throw new Error(
      `TikTok video upload failed (${uploadRes.status}): ${await readErrorBody(uploadRes)}`,
    );
  }

  return { publishId: initData.publish_id, uploadUrl: initData.upload_url };
}

/**
 * Photo / carousel posts require publicly reachable URLs on a domain (or URL
 * prefix) verified in the TikTok developer portal — local files alone cannot
 * be FILE_UPLOAD'd for photos.
 */
export async function createTikTokPhotoPost(input: {
  accessToken: string;
  title: string;
  description: string;
  photoUrls: string[];
  privacyLevel?: string;
}): Promise<{ publishId: string }> {
  if (input.photoUrls.length === 0) {
    throw new Error("TikTok photo post requires at least one photo URL");
  }
  if (input.photoUrls.length > 35) {
    throw new Error("TikTok photo posts support at most 35 images");
  }

  const creator = await queryTikTokCreatorInfo(input.accessToken);
  const privacyLevel =
    input.privacyLevel ?? pickTikTokPrivacyLevel(creator.privacy_level_options);

  const res = await fetch(TIKTOK_PHOTO_INIT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({
      post_info: {
        title: input.title.slice(0, 90),
        description: input.description.slice(0, 4000),
        privacy_level: privacyLevel,
        disable_comment: false,
        auto_add_music: true,
      },
      source_info: {
        source: "PULL_FROM_URL",
        photo_cover_index: 0,
        photo_images: input.photoUrls,
      },
      post_mode: "DIRECT_POST",
      media_type: "PHOTO",
    }),
  });
  if (!res.ok) {
    throw new Error(
      `TikTok photo init failed (${res.status}): ${await readErrorBody(res)}`,
    );
  }
  const envelope = (await res.json()) as TikTokApiEnvelope<{
    publish_id: string;
  }>;
  const data = assertTikTokOk(envelope, "TikTok photo init");
  return { publishId: data.publish_id };
}

export async function fetchTikTokPublishStatus(input: {
  accessToken: string;
  publishId: string;
}): Promise<Record<string, unknown>> {
  const res = await fetch(TIKTOK_STATUS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({ publish_id: input.publishId }),
  });
  if (!res.ok) {
    throw new Error(
      `TikTok status fetch failed (${res.status}): ${await readErrorBody(res)}`,
    );
  }
  const envelope = (await res.json()) as TikTokApiEnvelope<
    Record<string, unknown>
  >;
  return assertTikTokOk(envelope, "TikTok status fetch");
}

export function isVideoMime(mimeType: string): boolean {
  return mimeType.toLowerCase().startsWith("video/");
}

export function isImageMime(mimeType: string): boolean {
  return mimeType.toLowerCase().startsWith("image/");
}
