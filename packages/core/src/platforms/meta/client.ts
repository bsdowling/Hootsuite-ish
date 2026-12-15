import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { MetaAppConfig } from "../../config.js";
import type { MetaDestination, PublishMedia } from "../types.js";

const META_AUTH_URL = "https://www.facebook.com/dialog/oauth";

/** Scopes for Pages + IG Content Publishing (+ optional personal feed). */
export const META_SCOPES = [
  "public_profile",
  "email",
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "pages_read_user_content",
  "instagram_basic",
  "instagram_content_publish",
  "business_management",
] as const;

/** Personal timeline publish is largely deprecated; we only offer it when present. */
export const META_PERSONAL_PUBLISH_SCOPES = [
  "publish_actions",
  "user_posts",
] as const;

export type MetaTokenResponse = {
  access_token: string;
  token_type?: string;
  expires_in?: number;
};

export type MetaUserProfile = {
  id: string;
  name?: string;
  email?: string;
};

async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = await res.text();
    return text.slice(0, 2000);
  } catch {
    return "(unreadable body)";
  }
}

function graphBase(config: MetaAppConfig): string {
  return `https://graph.facebook.com/${config.graphVersion}`;
}

export function buildMetaAuthorizeUrl(input: {
  appId: string;
  redirectUri: string;
  state: string;
}): string {
  const params = new URLSearchParams({
    client_id: input.appId,
    redirect_uri: input.redirectUri,
    state: input.state,
    response_type: "code",
    scope: META_SCOPES.join(","),
    // Force an account chooser so “Add account” can attach a second FB login.
    auth_type: "rerequest",
  });
  return `${META_AUTH_URL}?${params.toString()}`;
}

export async function exchangeMetaCode(input: {
  config: MetaAppConfig;
  code: string;
}): Promise<MetaTokenResponse> {
  const params = new URLSearchParams({
    client_id: input.config.appId,
    client_secret: input.config.appSecret,
    redirect_uri: input.config.redirectUri,
    code: input.code,
  });
  const res = await fetch(`${graphBase(input.config)}/oauth/access_token?${params}`);
  if (!res.ok) {
    throw new Error(`Meta token exchange failed (${res.status}): ${await readErrorBody(res)}`);
  }
  return (await res.json()) as MetaTokenResponse;
}

export async function fetchMetaLongLivedUserToken(input: {
  config: MetaAppConfig;
  shortLivedToken: string;
}): Promise<MetaTokenResponse> {
  const params = new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: input.config.appId,
    client_secret: input.config.appSecret,
    fb_exchange_token: input.shortLivedToken,
  });
  const res = await fetch(`${graphBase(input.config)}/oauth/access_token?${params}`);
  if (!res.ok) {
    throw new Error(
      `Meta long-lived token exchange failed (${res.status}): ${await readErrorBody(res)}`,
    );
  }
  return (await res.json()) as MetaTokenResponse;
}

export async function fetchMetaUserProfile(
  config: MetaAppConfig,
  accessToken: string,
): Promise<MetaUserProfile> {
  const params = new URLSearchParams({
    fields: "id,name,email",
    access_token: accessToken,
  });
  const res = await fetch(`${graphBase(config)}/me?${params}`);
  if (!res.ok) {
    throw new Error(`Meta /me failed (${res.status}): ${await readErrorBody(res)}`);
  }
  return (await res.json()) as MetaUserProfile;
}

type PageEdge = {
  id: string;
  name?: string;
  access_token?: string;
  instagram_business_account?: { id: string; username?: string };
};

export async function listMetaDestinations(input: {
  config: MetaAppConfig;
  userAccessToken: string;
  metaUserId: string;
  metaUserName: string;
  scopes: string[];
}): Promise<MetaDestination[]> {
  const destinations: MetaDestination[] = [];
  const params = new URLSearchParams({
    fields:
      "id,name,access_token,instagram_business_account{id,username}",
    access_token: input.userAccessToken,
    limit: "100",
  });
  const res = await fetch(`${graphBase(input.config)}/me/accounts?${params}`);
  if (!res.ok) {
    throw new Error(`Meta /me/accounts failed (${res.status}): ${await readErrorBody(res)}`);
  }
  const body = (await res.json()) as { data?: PageEdge[] };
  for (const page of body.data ?? []) {
    if (!page.access_token) {
      continue;
    }
    destinations.push({
      id: `page:${page.id}`,
      kind: "page",
      platform: "facebook",
      accountId: page.id,
      displayName: `FB · ${page.name ?? page.id}`,
      accessToken: page.access_token,
      pageId: page.id,
      metaUserId: input.metaUserId,
      metaUserName: input.metaUserName,
    });
    const ig = page.instagram_business_account;
    if (ig?.id) {
      const handle = ig.username ? `@${ig.username}` : ig.id;
      destinations.push({
        id: `instagram:${ig.id}`,
        kind: "instagram",
        platform: "instagram",
        accountId: ig.id,
        displayName: `IG · ${handle}`,
        accessToken: page.access_token,
        pageId: page.id,
        igUsername: ig.username,
        metaUserId: input.metaUserId,
        metaUserName: input.metaUserName,
      });
    }
  }

  const scopeSet = new Set(input.scopes.map((s) => s.toLowerCase()));
  const personalAllowed = META_PERSONAL_PUBLISH_SCOPES.some((s) => scopeSet.has(s));
  if (personalAllowed) {
    destinations.push({
      id: `personal:${input.metaUserId}`,
      kind: "personal",
      platform: "facebook",
      accountId: input.metaUserId,
      displayName: `FB · Personal (${input.metaUserName})`,
      accessToken: input.userAccessToken,
      metaUserId: input.metaUserId,
      metaUserName: input.metaUserName,
    });
  }

  return destinations;
}

async function graphJson<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    throw new Error(`Meta Graph request failed (${res.status}): ${await readErrorBody(res)}`);
  }
  return (await res.json()) as T;
}

export async function createFacebookPageTextPost(input: {
  config: MetaAppConfig;
  pageId: string;
  accessToken: string;
  message: string;
}): Promise<{ id: string }> {
  const url = `${graphBase(input.config)}/${input.pageId}/feed`;
  const body = new URLSearchParams({
    message: input.message,
    access_token: input.accessToken,
  });
  return graphJson(url, { method: "POST", body });
}

export async function createFacebookPagePhotoPost(input: {
  config: MetaAppConfig;
  pageId: string;
  accessToken: string;
  message: string;
  media: PublishMedia;
  published?: boolean;
}): Promise<{ id: string; post_id?: string }> {
  const url = `${graphBase(input.config)}/${input.pageId}/photos`;
  const form = new FormData();
  form.set("message", input.message);
  form.set("published", String(input.published ?? true));
  form.set("access_token", input.accessToken);
  const bytes = new Uint8Array(readFileSync(input.media.filePath));
  form.set(
    "source",
    new Blob([bytes], { type: input.media.mimeType }),
    input.media.fileName || basename(input.media.filePath),
  );
  return graphJson(url, { method: "POST", body: form });
}

export async function createFacebookPageMultiPhotoPost(input: {
  config: MetaAppConfig;
  pageId: string;
  accessToken: string;
  message: string;
  mediaItems: PublishMedia[];
}): Promise<{ id: string }> {
  const attached: string[] = [];
  for (const media of input.mediaItems) {
    const uploaded = await createFacebookPagePhotoPost({
      config: input.config,
      pageId: input.pageId,
      accessToken: input.accessToken,
      message: "",
      media,
      published: false,
    });
    attached.push(uploaded.id);
  }
  const url = `${graphBase(input.config)}/${input.pageId}/feed`;
  const body = new URLSearchParams({
    message: input.message,
    access_token: input.accessToken,
  });
  attached.forEach((id, index) => {
    body.set(`attached_media[${index}]`, JSON.stringify({ media_fbid: id }));
  });
  return graphJson(url, { method: "POST", body });
}

export async function createFacebookPageVideoPost(input: {
  config: MetaAppConfig;
  pageId: string;
  accessToken: string;
  description: string;
  media: PublishMedia;
}): Promise<{ id: string }> {
  const url = `${graphBase(input.config)}/${input.pageId}/videos`;
  const form = new FormData();
  form.set("description", input.description);
  form.set("access_token", input.accessToken);
  const bytes = new Uint8Array(readFileSync(input.media.filePath));
  form.set(
    "source",
    new Blob([bytes], { type: input.media.mimeType || "video/mp4" }),
    input.media.fileName || basename(input.media.filePath),
  );
  return graphJson(url, { method: "POST", body: form });
}

export async function createFacebookPersonalFeedPost(input: {
  config: MetaAppConfig;
  userId: string;
  accessToken: string;
  message: string;
}): Promise<{ id: string }> {
  const url = `${graphBase(input.config)}/${input.userId}/feed`;
  const body = new URLSearchParams({
    message: input.message,
    access_token: input.accessToken,
  });
  const res = await fetch(url, { method: "POST", body });
  if (!res.ok) {
    const detail = await readErrorBody(res);
    throw new Error(
      `Personal Facebook feed publish failed (${res.status}): ${detail}. Meta often blocks personal-timeline API posts; use a Page destination instead.`,
    );
  }
  return (await res.json()) as { id: string };
}

async function fetchPhotoSourceUrl(input: {
  config: MetaAppConfig;
  photoId: string;
  accessToken: string;
}): Promise<string> {
  const params = new URLSearchParams({
    fields: "images",
    access_token: input.accessToken,
  });
  const photo = await graphJson<{ images?: Array<{ source?: string }> }>(
    `${graphBase(input.config)}/${input.photoId}?${params}`,
  );
  const source = photo.images?.[0]?.source;
  if (!source) {
    throw new Error(`Could not resolve Meta-hosted URL for photo ${input.photoId}`);
  }
  return source;
}

async function waitForIgContainer(input: {
  config: MetaAppConfig;
  containerId: string;
  accessToken: string;
  attempts?: number;
}): Promise<void> {
  const max = input.attempts ?? 20;
  for (let i = 0; i < max; i++) {
    const params = new URLSearchParams({
      fields: "status_code,status",
      access_token: input.accessToken,
    });
    const status = await graphJson<{ status_code?: string; status?: string }>(
      `${graphBase(input.config)}/${input.containerId}?${params}`,
    );
    if (status.status_code === "FINISHED") {
      return;
    }
    if (status.status_code === "ERROR") {
      throw new Error(`Instagram media container failed: ${status.status ?? "unknown"}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error("Timed out waiting for Instagram media container");
}

async function createIgImageContainer(input: {
  config: MetaAppConfig;
  igUserId: string;
  accessToken: string;
  imageUrl: string;
  caption?: string;
  isCarouselItem?: boolean;
}): Promise<{ id: string }> {
  const body = new URLSearchParams({
    image_url: input.imageUrl,
    access_token: input.accessToken,
  });
  if (input.caption && !input.isCarouselItem) {
    body.set("caption", input.caption);
  }
  if (input.isCarouselItem) {
    body.set("is_carousel_item", "true");
  }
  return graphJson(`${graphBase(input.config)}/${input.igUserId}/media`, {
    method: "POST",
    body,
  });
}

async function createIgReelContainer(input: {
  config: MetaAppConfig;
  igUserId: string;
  accessToken: string;
  videoUrl: string;
  caption: string;
}): Promise<{ id: string }> {
  const body = new URLSearchParams({
    media_type: "REELS",
    video_url: input.videoUrl,
    caption: input.caption,
    access_token: input.accessToken,
  });
  return graphJson(`${graphBase(input.config)}/${input.igUserId}/media`, {
    method: "POST",
    body,
  });
}

async function publishIgContainer(input: {
  config: MetaAppConfig;
  igUserId: string;
  accessToken: string;
  creationId: string;
}): Promise<{ id: string }> {
  const body = new URLSearchParams({
    creation_id: input.creationId,
    access_token: input.accessToken,
  });
  return graphJson(`${graphBase(input.config)}/${input.igUserId}/media_publish`, {
    method: "POST",
    body,
  });
}

/**
 * Host a local image on a Facebook Page as unpublished media, then reuse the
 * Meta CDN URL for Instagram Content Publishing (Graph requires a public URL).
 */
async function hostImageOnPage(input: {
  config: MetaAppConfig;
  pageId: string;
  accessToken: string;
  media: PublishMedia;
}): Promise<string> {
  const uploaded = await createFacebookPagePhotoPost({
    config: input.config,
    pageId: input.pageId,
    accessToken: input.accessToken,
    message: "",
    media: input.media,
    published: false,
  });
  return fetchPhotoSourceUrl({
    config: input.config,
    photoId: uploaded.id,
    accessToken: input.accessToken,
  });
}

async function hostVideoOnPage(input: {
  config: MetaAppConfig;
  pageId: string;
  accessToken: string;
  media: PublishMedia;
}): Promise<string> {
  // Unpublished Page video → fetch source URL for IG Reels container.
  const url = `${graphBase(input.config)}/${input.pageId}/videos`;
  const form = new FormData();
  form.set("published", "false");
  form.set("access_token", input.accessToken);
  const bytes = new Uint8Array(readFileSync(input.media.filePath));
  form.set(
    "source",
    new Blob([bytes], { type: input.media.mimeType || "video/mp4" }),
    input.media.fileName || basename(input.media.filePath),
  );
  const uploaded = await graphJson<{ id: string }>(url, { method: "POST", body: form });
  const params = new URLSearchParams({
    fields: "source",
    access_token: input.accessToken,
  });
  const video = await graphJson<{ source?: string }>(
    `${graphBase(input.config)}/${uploaded.id}?${params}`,
  );
  if (!video.source) {
    throw new Error(`Could not resolve Meta-hosted URL for video ${uploaded.id}`);
  }
  return video.source;
}

export async function createInstagramPublish(input: {
  config: MetaAppConfig;
  igUserId: string;
  pageId: string;
  accessToken: string;
  caption: string;
  mediaItems: PublishMedia[];
}): Promise<{ id: string }> {
  if (input.mediaItems.length === 0) {
    throw new Error(
      "Instagram feed posts require media. Personal Instagram accounts are not supported via the API — connect a Professional account linked to a Facebook Page.",
    );
  }

  const images = input.mediaItems.filter((m) => m.mimeType.startsWith("image/"));
  const videos = input.mediaItems.filter((m) => m.mimeType.startsWith("video/"));

  if (videos.length && images.length) {
    throw new Error("Instagram publish: mix of images and video is not supported in one post.");
  }

  if (videos.length === 1) {
    const video = videos[0]!;
    const videoUrl = await hostVideoOnPage({
      config: input.config,
      pageId: input.pageId,
      accessToken: input.accessToken,
      media: video,
    });
    const container = await createIgReelContainer({
      config: input.config,
      igUserId: input.igUserId,
      accessToken: input.accessToken,
      videoUrl,
      caption: input.caption,
    });
    await waitForIgContainer({
      config: input.config,
      containerId: container.id,
      accessToken: input.accessToken,
    });
    return publishIgContainer({
      config: input.config,
      igUserId: input.igUserId,
      accessToken: input.accessToken,
      creationId: container.id,
    });
  }

  if (videos.length > 1) {
    throw new Error("Instagram supports one Reel/video per publish.");
  }

  if (images.length === 1) {
    const image = images[0]!;
    const imageUrl = await hostImageOnPage({
      config: input.config,
      pageId: input.pageId,
      accessToken: input.accessToken,
      media: image,
    });
    const container = await createIgImageContainer({
      config: input.config,
      igUserId: input.igUserId,
      accessToken: input.accessToken,
      imageUrl,
      caption: input.caption,
    });
    await waitForIgContainer({
      config: input.config,
      containerId: container.id,
      accessToken: input.accessToken,
    });
    return publishIgContainer({
      config: input.config,
      igUserId: input.igUserId,
      accessToken: input.accessToken,
      creationId: container.id,
    });
  }

  // Carousel
  const childIds: string[] = [];
  for (const media of images) {
    const imageUrl = await hostImageOnPage({
      config: input.config,
      pageId: input.pageId,
      accessToken: input.accessToken,
      media,
    });
    const child = await createIgImageContainer({
      config: input.config,
      igUserId: input.igUserId,
      accessToken: input.accessToken,
      imageUrl,
      isCarouselItem: true,
    });
    childIds.push(child.id);
  }
  const body = new URLSearchParams({
    media_type: "CAROUSEL",
    children: childIds.join(","),
    caption: input.caption,
    access_token: input.accessToken,
  });
  const carousel = await graphJson<{ id: string }>(
    `${graphBase(input.config)}/${input.igUserId}/media`,
    { method: "POST", body },
  );
  await waitForIgContainer({
    config: input.config,
    containerId: carousel.id,
    accessToken: input.accessToken,
  });
  return publishIgContainer({
    config: input.config,
    igUserId: input.igUserId,
    accessToken: input.accessToken,
    creationId: carousel.id,
  });
}
