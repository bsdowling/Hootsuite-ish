import { randomUUID } from "node:crypto";
import { getYouTubeConfig, type YouTubeAppConfig } from "../../config.js";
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
import { resolvePublishMedia } from "../types.js";
import {
  buildYouTubeAuthorizeUrl,
  exchangeYouTubeCode,
  listYouTubeChannels,
  uploadYouTubeVideo,
  YOUTUBE_SCOPES,
} from "./client.js";
import {
  consumeYouTubePendingSession,
  createYouTubePendingSession,
} from "./pending.js";

function requireCredentials(config: YouTubeAppConfig): void {
  if (!config.clientId || !config.clientSecret) {
    throw new Error(
      "YouTube/Google client id/secret missing. Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in .env (see Setup), or enable HOOTSUITE_ISH_YOUTUBE_MOCK=1.",
    );
  }
}

function mockChannels() {
  return [
    { id: "mock-yt-channel-a", displayName: "Mock Channel A" },
    { id: "mock-yt-channel-b", displayName: "Mock Channel B" },
  ];
}

function profileForChannel(input: {
  channelId: string;
  displayName: string;
  token: ConnectedProfile["token"];
  scopes: string[];
}): ConnectedProfile {
  return {
    platform: "youtube",
    accountId: input.channelId,
    displayName: input.displayName,
    scopes: input.scopes,
    token: {
      ...input.token,
      raw: {
        ...(input.token.raw ?? {}),
        channelId: input.channelId,
        channelTitle: input.displayName,
      },
    },
  };
}

async function mockPublish(input: PublishInput): Promise<PublishResult> {
  const media = resolvePublishMedia(input);
  const video = media.find((m) => m.mimeType.toLowerCase().startsWith("video/"));
  if (!video) {
    throw new Error("YouTube publish requires a video file.");
  }
  const id = `mock-yt-video-${randomUUID()}`;
  return {
    externalPostId: id,
    raw: {
      mock: true,
      title: input.title?.trim() || input.caption.slice(0, 100) || "Untitled",
      description: input.caption,
      channelId: input.externalAccountId,
      mediaPath: video.filePath,
    },
  };
}

export class YouTubeAdapter implements PlatformAdapter {
  readonly platform = "youtube" as const;
  readonly displayName = "YouTube";
  readonly capabilities = {
    text: false,
    singleImage: false,
    video: true,
    carousel: false,
  };

  constructor(private readonly getConfig: () => YouTubeAppConfig = getYouTubeConfig) {}

  async startOAuth(input: { redirectUri: string }): Promise<OAuthStartResult> {
    const config = this.getConfig();
    const state = createOAuthState("youtube");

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
      authorizationUrl: buildYouTubeAuthorizeUrl({
        clientId: config.clientId,
        redirectUri: input.redirectUri,
        state,
      }),
    };
  }

  async finishOAuth(input: OAuthCallbackInput): Promise<OAuthFinishResult> {
    const consumed = consumeOAuthState(input.state, "youtube");
    if (!consumed.ok) {
      throw new Error("Invalid or expired OAuth state. Start Connect YouTube again.");
    }

    const config = this.getConfig();
    if (config.mock) {
      const destinations = mockChannels();
      const token = {
        accessToken: `mock-access-${randomUUID()}`,
        refreshToken: `mock-refresh-${randomUUID()}`,
        expiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
        raw: { mock: true },
      };
      const session = createYouTubePendingSession({
        token,
        scopes: [...YOUTUBE_SCOPES],
        destinations,
        googleAccountHint: "mock-google@example.com",
      });
      return {
        kind: "choose_destination",
        platform: "youtube",
        sessionId: session.id,
        destinations,
        hint: session.googleAccountHint,
      };
    }

    requireCredentials(config);
    const tokenRes = await exchangeYouTubeCode({ config, code: input.code });
    const channels = await listYouTubeChannels(tokenRes.access_token);
    if (channels.length === 0) {
      throw new Error(
        "No YouTube channels found for this Google account. Create a channel, then reconnect.",
      );
    }

    const expiresAt =
      typeof tokenRes.expires_in === "number"
        ? new Date(Date.now() + tokenRes.expires_in * 1000).toISOString()
        : undefined;
    const scopes = (tokenRes.scope ?? YOUTUBE_SCOPES.join(" "))
      .split(/[,\s]+/)
      .filter(Boolean);
    const token = {
      accessToken: tokenRes.access_token,
      refreshToken: tokenRes.refresh_token,
      expiresAt,
      raw: { scope: tokenRes.scope },
    };

    const destinations = channels.map((ch) => ({
      id: ch.id,
      displayName: ch.title,
    }));

    if (destinations.length === 1) {
      const only = destinations[0]!;
      return {
        kind: "connected",
        profile: profileForChannel({
          channelId: only.id,
          displayName: only.displayName,
          token,
          scopes,
        }),
      };
    }

    const session = createYouTubePendingSession({
      token,
      scopes,
      destinations,
    });
    return {
      kind: "choose_destination",
      platform: "youtube",
      sessionId: session.id,
      destinations,
    };
  }

  async selectDestination(input: {
    sessionId: string;
    destinationId: string;
  }): Promise<ConnectedProfile> {
    const session = consumeYouTubePendingSession(input.sessionId);
    if (!session) {
      throw new Error("YouTube channel session expired. Connect YouTube again.");
    }
    const chosen = session.destinations.find((d) => d.id === input.destinationId);
    if (!chosen) {
      throw new Error("Unknown YouTube channel selection.");
    }
    return profileForChannel({
      channelId: chosen.id,
      displayName: chosen.displayName,
      token: session.token,
      scopes: session.scopes,
    });
  }

  async publish(input: PublishInput): Promise<PublishResult> {
    const config = this.getConfig();
    if (config.mock || input.accessToken.startsWith("mock-access-")) {
      return mockPublish(input);
    }

    const media = resolvePublishMedia(input);
    const video = media.find((m) => m.mimeType.toLowerCase().startsWith("video/"));
    if (!video) {
      throw new Error("YouTube publish requires a video file (community image posts are out of scope).");
    }
    if (media.length > 1) {
      throw new Error("YouTube upload accepts one video per publish.");
    }

    const title =
      input.title?.trim() ||
      input.caption.split("\n").map((l) => l.trim()).find(Boolean) ||
      "Untitled";

    const result = await uploadYouTubeVideo({
      accessToken: input.accessToken,
      filePath: video.filePath,
      mimeType: video.mimeType,
      title,
      description: input.caption,
    });
    return {
      externalPostId: result.id,
      raw: { channelId: input.externalAccountId, title },
    };
  }
}

export function createYouTubeAdapter(): YouTubeAdapter {
  return new YouTubeAdapter();
}
