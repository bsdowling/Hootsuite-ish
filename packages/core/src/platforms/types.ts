import type { SecretRecord } from "../secrets/index.js";

/** Platforms the monorepo will eventually support. Only LinkedIn is live in M1. */
export type PlatformId =
  | "linkedin"
  | "facebook"
  | "instagram"
  | "x"
  | "youtube"
  | "tiktok";

export type PublishMedia = {
  /** Absolute path to a local media file (image or video). */
  filePath: string;
  mimeType: string;
  fileName: string;
  /**
   * Public image URLs for TikTok photo/carousel (PULL_FROM_URL on a verified
   * domain). When set, preferred over the local image path for TikTok photos.
   */
  photoUrls?: string[];
};

export type PublishInput = {
  caption: string;
  media?: PublishMedia;
  /** Platform account id / person id (not the local SQLite row id). */
  externalAccountId: string;
  accessToken: string;
};

export type PublishResult = {
  externalPostId: string;
  raw?: Record<string, unknown>;
};

export type OAuthStartResult = {
  authorizationUrl: string;
  state: string;
};

export type OAuthCallbackInput = {
  code: string;
  state: string;
};

export type ConnectedProfile = {
  platform: PlatformId;
  accountId: string;
  displayName: string;
  scopes: string[];
  token: SecretRecord;
};

/**
 * One adapter per network. OAuth + publish share this contract so the
 * scheduler (later) and publish-now use the same code path.
 */
export interface PlatformAdapter {
  readonly platform: PlatformId;
  readonly displayName: string;
  /** Human-facing capability notes for Setup / compose. */
  readonly capabilities: {
    text: boolean;
    singleImage: boolean;
    video: boolean;
    carousel: boolean;
  };

  startOAuth(input: { redirectUri: string }): Promise<OAuthStartResult>;
  finishOAuth(input: OAuthCallbackInput): Promise<ConnectedProfile>;
  publish(input: PublishInput): Promise<PublishResult>;
}
