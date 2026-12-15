import { randomUUID } from "node:crypto";
import { getXConfig, type XAppConfig } from "../../config.js";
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
  buildXAuthorizeUrl,
  createPkcePair,
  createXTweet,
  exchangeXCode,
  fetchXUser,
  uploadXMedia,
  X_SCOPES,
} from "./client.js";

const MAX_IMAGES = 4;

function requireCredentials(config: XAppConfig): void {
  if (!config.clientId) {
    throw new Error(
      "X client id missing. Set X_CLIENT_ID in .env (see Setup), or enable HOOTSUITE_ISH_X_MOCK=1.",
    );
  }
}

function mockFinishOAuth(): ConnectedProfile {
  const accountId = "mock-x-user";
  return {
    platform: "x",
    accountId,
    displayName: "Mock X User (@mock_x)",
    scopes: [...X_SCOPES],
    token: {
      accessToken: `mock-access-${randomUUID()}`,
      refreshToken: `mock-refresh-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
      raw: { mock: true, username: "mock_x" },
    },
  };
}

async function mockPublish(input: PublishInput): Promise<PublishResult> {
  const media = resolvePublishMedia(input);
  const id = `mock-tweet-${randomUUID()}`;
  return {
    externalPostId: id,
    raw: {
      mock: true,
      caption: input.caption,
      mediaCount: media.length,
      mediaTypes: media.map((m) => m.mimeType),
    },
  };
}

function assertXMedia(media: ReturnType<typeof resolvePublishMedia>): void {
  if (media.length === 0) {
    return;
  }
  const videos = media.filter((m) => m.mimeType.toLowerCase().startsWith("video/"));
  const images = media.filter((m) => m.mimeType.toLowerCase().startsWith("image/"));
  if (videos.length > 0 && images.length > 0) {
    throw new Error("X posts support either up to 4 images or one video, not both.");
  }
  if (videos.length > 1) {
    throw new Error("X supports only one video per post.");
  }
  if (images.length > MAX_IMAGES) {
    throw new Error(`X supports at most ${MAX_IMAGES} images per post.`);
  }
  for (const item of media) {
    const lower = item.mimeType.toLowerCase();
    if (!lower.startsWith("image/") && !lower.startsWith("video/")) {
      throw new Error(`Unsupported X media type "${item.mimeType}".`);
    }
  }
}

export class XAdapter implements PlatformAdapter {
  readonly platform = "x" as const;
  readonly displayName = "X";
  readonly capabilities = {
    text: true,
    singleImage: true,
    video: true,
    carousel: true,
  };

  constructor(private readonly getConfig: () => XAppConfig = getXConfig) {}

  async startOAuth(input: { redirectUri: string }): Promise<OAuthStartResult> {
    const config = this.getConfig();
    const { codeVerifier, codeChallenge } = createPkcePair();
    const state = createOAuthState("x", { codeVerifier });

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
      authorizationUrl: buildXAuthorizeUrl({
        clientId: config.clientId,
        redirectUri: input.redirectUri,
        state,
        codeChallenge,
      }),
    };
  }

  async finishOAuth(input: OAuthCallbackInput): Promise<OAuthFinishResult> {
    const consumed = consumeOAuthState(input.state, "x");
    if (!consumed.ok) {
      throw new Error("Invalid or expired OAuth state. Start Connect X again.");
    }

    const config = this.getConfig();
    if (config.mock) {
      return { kind: "connected", profile: mockFinishOAuth() };
    }

    requireCredentials(config);
    if (!consumed.codeVerifier) {
      throw new Error("Missing PKCE code verifier. Start Connect X again.");
    }

    const token = await exchangeXCode({
      config,
      code: input.code,
      codeVerifier: consumed.codeVerifier,
    });
    const user = await fetchXUser(token.access_token);
    const expiresAt =
      typeof token.expires_in === "number"
        ? new Date(Date.now() + token.expires_in * 1000).toISOString()
        : undefined;

    return {
      kind: "connected",
      profile: {
        platform: "x",
        accountId: user.id,
        displayName: `${user.name} (@${user.username})`,
        scopes: (token.scope ?? X_SCOPES.join(" ")).split(/[,\s]+/).filter(Boolean),
        token: {
          accessToken: token.access_token,
          refreshToken: token.refresh_token,
          expiresAt,
          raw: {
            scope: token.scope,
            username: user.username,
            name: user.name,
          },
        },
      },
    };
  }

  async publish(input: PublishInput): Promise<PublishResult> {
    const config = this.getConfig();
    if (config.mock || input.accessToken.startsWith("mock-access-")) {
      const media = resolvePublishMedia(input);
      assertXMedia(media);
      return mockPublish(input);
    }

    const media = resolvePublishMedia(input);
    assertXMedia(media);

    const mediaIds: string[] = [];
    for (const item of media) {
      const id = await uploadXMedia({
        accessToken: input.accessToken,
        filePath: item.filePath,
        mimeType: item.mimeType,
        fileName: item.fileName,
      });
      mediaIds.push(id);
    }

    const text = input.caption.trim() || (mediaIds.length > 0 ? "" : "");
    if (!text && mediaIds.length === 0) {
      throw new Error("X publish requires text and/or media.");
    }

    const result = await createXTweet({
      accessToken: input.accessToken,
      text: text || " ",
      mediaIds: mediaIds.length > 0 ? mediaIds : undefined,
    });
    return { externalPostId: result.id, raw: { mediaIds } };
  }
}

export function createXAdapter(): XAdapter {
  return new XAdapter();
}
