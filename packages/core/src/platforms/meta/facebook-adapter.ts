import { randomUUID } from "node:crypto";
import { getMetaConfig, type MetaAppConfig } from "../../config.js";
import { createOAuthState, consumeOAuthState } from "../oauth-state.js";
import type {
  MetaDestination,
  OAuthCallbackInput,
  OAuthFinishResult,
  OAuthStartResult,
  PlatformAdapter,
  PublishInput,
  PublishMedia,
  PublishResult,
} from "../types.js";
import {
  buildMetaAuthorizeUrl,
  createFacebookPageMultiPhotoPost,
  createFacebookPagePhotoPost,
  createFacebookPageTextPost,
  createFacebookPageVideoPost,
  createFacebookPersonalFeedPost,
  exchangeMetaCode,
  fetchMetaLongLivedUserToken,
  fetchMetaUserProfile,
  listMetaDestinations,
  META_SCOPES,
} from "./client.js";
import { createMetaPendingSession } from "./session.js";

function requireCredentials(config: MetaAppConfig): void {
  if (!config.appId || !config.appSecret) {
    throw new Error(
      "Meta app id/secret missing. Set META_APP_ID and META_APP_SECRET in .env (see Setup), or enable HOOTSUITE_ISH_META_MOCK=1.",
    );
  }
}

function collectMedia(input: PublishInput): PublishMedia[] {
  if (input.mediaItems?.length) {
    return input.mediaItems;
  }
  if (input.media) {
    return [input.media];
  }
  return [];
}

function mockDestinations(metaUserId: string, metaUserName: string): MetaDestination[] {
  const pageToken = `mock-page-token-${randomUUID()}`;
  return [
    {
      id: "page:mock-page-1",
      kind: "page",
      platform: "facebook",
      accountId: "mock-page-1",
      displayName: "FB · Living in Montgomery",
      accessToken: pageToken,
      pageId: "mock-page-1",
      metaUserId,
      metaUserName,
    },
    {
      id: "instagram:mock-ig-1",
      kind: "instagram",
      platform: "instagram",
      accountId: "mock-ig-1",
      displayName: "IG · @livinginmontgomery",
      accessToken: pageToken,
      pageId: "mock-page-1",
      igUsername: "livinginmontgomery",
      metaUserId,
      metaUserName,
    },
    {
      id: `personal:${metaUserId}`,
      kind: "personal",
      platform: "facebook",
      accountId: metaUserId,
      displayName: `FB · Personal (${metaUserName})`,
      accessToken: `mock-user-token-${randomUUID()}`,
      metaUserId,
      metaUserName,
    },
  ];
}

function mockFinishOAuth(): OAuthFinishResult {
  const accountId = `mock-meta-user-${randomUUID().slice(0, 8)}`;
  const displayName = "Mock Meta User";
  const scopes = [...META_SCOPES, "publish_actions"];
  const accessToken = `mock-access-${randomUUID()}`;
  const destinations = mockDestinations(accountId, displayName);
  const session = createMetaPendingSession({
    metaUserId: accountId,
    metaUserName: displayName,
    userAccessToken: accessToken,
    scopes,
    expiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
    destinations,
  });
  return {
    kind: "choose_destination",
    platform: "facebook",
    sessionId: session.id,
    destinations: destinations.map((dest) => ({
      id: dest.id,
      displayName: `${dest.displayName} (${dest.kind})`,
      meta: { kind: dest.kind, platform: dest.platform },
    })),
    hint: "Pick Page / Instagram Professional / personal destinations to enable.",
  };
}

async function mockPublish(input: PublishInput): Promise<PublishResult> {
  const media = collectMedia(input);
  const kind = input.meta?.destinationKind ?? "page";
  return {
    externalPostId: `fb_mock_${kind}_${randomUUID()}`,
    raw: {
      mock: true,
      kind,
      caption: input.caption,
      mediaCount: media.length,
      mediaTypes: media.map((m) => m.mimeType),
    },
  };
}


export class FacebookAdapter implements PlatformAdapter {
  readonly platform = "facebook" as const;
  readonly displayName = "Facebook";
  readonly capabilities = {
    text: true,
    singleImage: true,
    video: true,
    carousel: true,
  };

  constructor(private readonly getConfig: () => MetaAppConfig = getMetaConfig) {}

  async startOAuth(input: { redirectUri: string }): Promise<OAuthStartResult> {
    const config = this.getConfig();
    const state = createOAuthState("facebook");

    if (config.mock) {
      const params = new URLSearchParams({
        code: "mock-meta-auth-code",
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
      authorizationUrl: buildMetaAuthorizeUrl({
        appId: config.appId,
        redirectUri: input.redirectUri,
        state,
      }),
    };
  }

  /**
   * Completes Facebook Login and opens a pending destination-selection session
   * (Pages + linked IG + optional personal). Does not write account rows yet.
   */
  async finishOAuth(input: OAuthCallbackInput): Promise<OAuthFinishResult> {
    const consumed = consumeOAuthState(input.state, "facebook");
    if (!consumed.ok) {
      throw new Error("Invalid or expired OAuth state. Start Add Facebook account again.");
    }

    const config = this.getConfig();
    if (config.mock) {
      return mockFinishOAuth();
    }

    requireCredentials(config);
    const shortLived = await exchangeMetaCode({ config, code: input.code });
    let token = shortLived;
    try {
      token = await fetchMetaLongLivedUserToken({
        config,
        shortLivedToken: shortLived.access_token,
      });
    } catch {
      // Fall back to short-lived token if exchange is unavailable.
    }

    const profile = await fetchMetaUserProfile(config, token.access_token);
    const displayName = profile.name?.trim() || profile.email || profile.id;
    const scopes = [...META_SCOPES];
    const destinations = await listMetaDestinations({
      config,
      userAccessToken: token.access_token,
      metaUserId: profile.id,
      metaUserName: displayName,
      scopes,
    });

    const expiresAt =
      typeof token.expires_in === "number"
        ? new Date(Date.now() + token.expires_in * 1000).toISOString()
        : undefined;

    const session = createMetaPendingSession({
      metaUserId: profile.id,
      metaUserName: displayName,
      userAccessToken: token.access_token,
      scopes,
      expiresAt,
      destinations,
    });

    return {
      kind: "choose_destination",
      platform: "facebook",
      sessionId: session.id,
      destinations: destinations.map((dest) => ({
        id: dest.id,
        displayName: `${dest.displayName} (${dest.kind})`,
        meta: { kind: dest.kind, platform: dest.platform },
      })),
      hint: "Pick Page / Instagram Professional / personal destinations to enable.",
    };
  }

  async publish(input: PublishInput): Promise<PublishResult> {
    const config = this.getConfig();
    if (config.mock || input.accessToken.startsWith("mock-")) {
      return mockPublish(input);
    }

    const kind = input.meta?.destinationKind ?? "page";
    const media = collectMedia(input);

    if (kind === "personal") {
      if (media.length) {
        throw new Error(
          "Personal Facebook API path supports text-only in this app (and Meta may still reject it). Prefer a Page destination for media.",
        );
      }
      const result = await createFacebookPersonalFeedPost({
        config,
        userId: input.externalAccountId,
        accessToken: input.accessToken,
        message: input.caption,
      });
      return { externalPostId: result.id };
    }

    const pageId = input.externalAccountId;
    if (media.length === 0) {
      const result = await createFacebookPageTextPost({
        config,
        pageId,
        accessToken: input.accessToken,
        message: input.caption,
      });
      return { externalPostId: result.id };
    }

    const videos = media.filter((m) => m.mimeType.startsWith("video/"));
    const images = media.filter((m) => m.mimeType.startsWith("image/"));

    if (videos.length && images.length) {
      throw new Error("Facebook Page publish: cannot mix images and video in one post.");
    }
    if (videos.length > 1) {
      throw new Error("Facebook Page publish: one video per post.");
    }
    if (videos.length === 1) {
      const video = videos[0]!;
      const result = await createFacebookPageVideoPost({
        config,
        pageId,
        accessToken: input.accessToken,
        description: input.caption,
        media: video,
      });
      return { externalPostId: result.id };
    }

    if (images.length === 1) {
      const image = images[0]!;
      const result = await createFacebookPagePhotoPost({
        config,
        pageId,
        accessToken: input.accessToken,
        message: input.caption,
        media: image,
      });
      return { externalPostId: result.post_id ?? result.id };
    }

    const result = await createFacebookPageMultiPhotoPost({
      config,
      pageId,
      accessToken: input.accessToken,
      message: input.caption,
      mediaItems: images,
    });
    return { externalPostId: result.id };
  }
}

export function createFacebookAdapter(): FacebookAdapter {
  return new FacebookAdapter();
}
