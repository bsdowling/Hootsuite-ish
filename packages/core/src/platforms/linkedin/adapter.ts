import { randomUUID } from "node:crypto";
import { getLinkedInConfig, type LinkedInAppConfig } from "../../config.js";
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
  buildLinkedInAuthorizeUrl,
  createLinkedInImagePost,
  createLinkedInTextPost,
  exchangeLinkedInCode,
  fetchLinkedInUserInfo,
  LINKEDIN_SCOPES,
} from "./client.js";

function requireCredentials(config: LinkedInAppConfig): void {
  if (!config.clientId || !config.clientSecret) {
    throw new Error(
      "LinkedIn client id/secret missing. Set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET in .env (see Setup), or enable HOOTSUITE_ISH_LINKEDIN_MOCK=1.",
    );
  }
}

function mockFinishOAuth(_input: OAuthCallbackInput): ConnectedProfile {
  const accountId = "mock-linkedin-member";
  return {
    platform: "linkedin",
    accountId,
    displayName: "Mock LinkedIn Member",
    scopes: [...LINKEDIN_SCOPES],
    token: {
      accessToken: `mock-access-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
      raw: { mock: true },
    },
  };
}

async function mockPublish(input: PublishInput): Promise<PublishResult> {
  const id = `urn:li:share:mock-${randomUUID()}`;
  return {
    externalPostId: id,
    raw: {
      mock: true,
      caption: input.caption,
      hasMedia: Boolean(input.media),
      mediaPath: input.media?.filePath,
    },
  };
}

export class LinkedInAdapter implements PlatformAdapter {
  readonly platform = "linkedin" as const;
  readonly displayName = "LinkedIn";
  readonly capabilities = {
    text: true,
    singleImage: true,
    video: false,
    carousel: false,
  };

  constructor(private readonly getConfig: () => LinkedInAppConfig = getLinkedInConfig) {}

  async startOAuth(input: { redirectUri: string }): Promise<OAuthStartResult> {
    const config = this.getConfig();
    const state = createOAuthState("linkedin");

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
      authorizationUrl: buildLinkedInAuthorizeUrl({
        clientId: config.clientId,
        redirectUri: input.redirectUri,
        state,
      }),
    };
  }

  async finishOAuth(input: OAuthCallbackInput): Promise<OAuthFinishResult> {
    const consumed = consumeOAuthState(input.state, "linkedin");
    if (!consumed.ok) {
      throw new Error("Invalid or expired OAuth state. Start Connect LinkedIn again.");
    }

    const config = this.getConfig();
    if (config.mock) {
      return { kind: "connected", profile: mockFinishOAuth(input) };
    }

    requireCredentials(config);
    const token = await exchangeLinkedInCode({ config, code: input.code });
    const profile = await fetchLinkedInUserInfo(token.access_token);
    const displayName =
      profile.name?.trim() ||
      [profile.given_name, profile.family_name].filter(Boolean).join(" ") ||
      profile.email ||
      profile.sub;

    const expiresAt =
      typeof token.expires_in === "number"
        ? new Date(Date.now() + token.expires_in * 1000).toISOString()
        : undefined;

    return {
      kind: "connected",
      profile: {
        platform: "linkedin",
        accountId: profile.sub,
        displayName,
        scopes: (token.scope ?? LINKEDIN_SCOPES.join(" ")).split(/[,\s]+/).filter(Boolean),
        token: {
          accessToken: token.access_token,
          refreshToken: token.refresh_token,
          expiresAt,
          raw: {
            idToken: token.id_token,
            scope: token.scope,
            picture: profile.picture,
            email: profile.email,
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

    if (input.media) {
      const result = await createLinkedInImagePost({
        accessToken: input.accessToken,
        accountId: input.externalAccountId,
        commentary: input.caption,
        filePath: input.media.filePath,
        mimeType: input.media.mimeType,
      });
      return { externalPostId: result.id, raw: { asset: result.asset } };
    }

    const result = await createLinkedInTextPost({
      accessToken: input.accessToken,
      accountId: input.externalAccountId,
      commentary: input.caption,
    });
    return { externalPostId: result.id };
  }
}

export function createLinkedInAdapter(): LinkedInAdapter {
  return new LinkedInAdapter();
}
