import { randomUUID } from "node:crypto";
import { getTikTokConfig, type TikTokAppConfig } from "../../config.js";
import { createOAuthState, consumeOAuthState } from "../oauth-state.js";
import type {
  ConnectedProfile,
  OAuthCallbackInput,
  OAuthFinishResult,
  OAuthStartResult,
  PlatformAdapter,
  PublishInput,
  PublishResult,
} from "../types.js";
import {
  buildTikTokAuthorizeUrl,
  createTikTokPhotoPost,
  createTikTokVideoPost,
  exchangeTikTokCode,
  fetchTikTokUserInfo,
  isImageMime,
  isVideoMime,
  TIKTOK_SCOPES,
} from "./client.js";

function requireCredentials(config: TikTokAppConfig): void {
  if (!config.clientKey || !config.clientSecret) {
    throw new Error(
      "TikTok client key/secret missing. Set TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET in .env (see Setup), or enable HOOTSUITE_ISH_TIKTOK_MOCK=1.",
    );
  }
}

function mockFinishOAuth(_input: OAuthCallbackInput): ConnectedProfile {
  const accountId = `mock-tiktok-creator-${randomUUID().slice(0, 8)}`;
  return {
    platform: "tiktok",
    accountId,
    displayName: "Mock TikTok Creator",
    scopes: [...TIKTOK_SCOPES],
    token: {
      accessToken: `mock-access-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      raw: { mock: true, open_id: accountId },
    },
  };
}

async function mockPublish(input: PublishInput): Promise<PublishResult> {
  const kind = input.media
    ? isVideoMime(input.media.mimeType)
      ? "video"
      : input.media.photoUrls && input.media.photoUrls.length > 1
        ? "carousel"
        : "photo"
    : "none";
  if (kind === "none") {
    throw new Error(
      "TikTok does not support text-only posts. Attach a video (primary) or photo URL(s).",
    );
  }
  const id = `tt_mock_${kind}~${randomUUID()}`;
  return {
    externalPostId: id,
    raw: {
      mock: true,
      kind,
      caption: input.caption,
      mediaPath: input.media?.filePath,
      photoUrls: input.media?.photoUrls,
      note: "Unaudited TikTok apps restrict direct posts to private viewing until Content Posting API review passes.",
    },
  };
}

export class TikTokAdapter implements PlatformAdapter {
  readonly platform = "tiktok" as const;
  readonly displayName = "TikTok";
  readonly capabilities = {
    text: false,
    singleImage: true,
    video: true,
    carousel: true,
  };

  constructor(private readonly getConfig: () => TikTokAppConfig = getTikTokConfig) {}

  async startOAuth(input: { redirectUri: string }): Promise<OAuthStartResult> {
    const config = this.getConfig();
    const state = createOAuthState("tiktok");

    if (config.mock) {
      const params = new URLSearchParams({
        code: "mock-auth-code",
        state,
      });
      return {
        state,
        authorizationUrl: `${input.redirectUri}?${params.toString()}`,
      };
    }

    requireCredentials(config);
    return {
      state,
      authorizationUrl: buildTikTokAuthorizeUrl({
        clientKey: config.clientKey,
        redirectUri: input.redirectUri,
        state,
        disableAutoAuth: true,
      }),
    };
  }

  async finishOAuth(input: OAuthCallbackInput): Promise<OAuthFinishResult> {
    const consumed = consumeOAuthState(input.state, "tiktok");
    if (!consumed.ok) {
      throw new Error("Invalid or expired OAuth state. Start Connect TikTok again.");
    }

    const config = this.getConfig();
    if (config.mock) {
      return { kind: "connected", profile: mockFinishOAuth(input) };
    }

    requireCredentials(config);
    const token = await exchangeTikTokCode({ config, code: input.code });
    let displayName = token.open_id;
    try {
      const profile = await fetchTikTokUserInfo(token.access_token);
      displayName =
        profile.display_name?.trim() || profile.open_id || token.open_id;
    } catch {
      // Profile fetch is best-effort; open_id is enough to store the connection.
    }

    const expiresAt =
      typeof token.expires_in === "number"
        ? new Date(Date.now() + token.expires_in * 1000).toISOString()
        : undefined;

    return {
      kind: "connected",
      profile: {
        platform: "tiktok",
        accountId: token.open_id,
        displayName,
        scopes: (token.scope ?? TIKTOK_SCOPES.join(","))
          .split(/[,\s]+/)
          .filter(Boolean),
        token: {
          accessToken: token.access_token,
          refreshToken: token.refresh_token,
          expiresAt,
          raw: {
            open_id: token.open_id,
            scope: token.scope,
            refresh_expires_in: token.refresh_expires_in,
          },
        },
      },
    };
  }

  async publish(input: PublishInput): Promise<PublishResult> {
    const config = this.getConfig();
    if (config.mock || input.accessToken.startsWith("mock-access-")) {
      return mockPublish(input);
    }

    if (!input.media) {
      throw new Error(
        "TikTok does not support text-only posts. Attach a video (primary) or provide verified photo URL(s).",
      );
    }

    const photoUrls = input.media.photoUrls?.filter(Boolean) ?? [];
    if (photoUrls.length > 0 || isImageMime(input.media.mimeType)) {
      if (photoUrls.length === 0) {
        throw new Error(
          "TikTok photo/carousel posts require publicly reachable URLs on a domain verified in the TikTok developer portal (PULL_FROM_URL). Pass photoUrls, or publish a local video instead.",
        );
      }
      const result = await createTikTokPhotoPost({
        accessToken: input.accessToken,
        title: input.caption.slice(0, 90) || "Photo",
        description: input.caption,
        photoUrls,
      });
      return {
        externalPostId: result.publishId,
        raw: {
          mediaType: "PHOTO",
          photoCount: photoUrls.length,
          auditNote:
            "Until Content Posting API audit passes, direct posts are restricted to private viewing.",
        },
      };
    }

    if (!isVideoMime(input.media.mimeType)) {
      throw new Error(
        `Unsupported TikTok media type "${input.media.mimeType}". Use video/mp4 (primary) or verified photo URLs.`,
      );
    }

    const result = await createTikTokVideoPost({
      accessToken: input.accessToken,
      title: input.caption,
      filePath: input.media.filePath,
      mimeType: input.media.mimeType,
    });
    return {
      externalPostId: result.publishId,
      raw: {
        mediaType: "VIDEO",
        auditNote:
          "Until Content Posting API audit passes, direct posts are restricted to private viewing.",
      },
    };
  }
}

export function createTikTokAdapter(): TikTokAdapter {
  return new TikTokAdapter();
}
