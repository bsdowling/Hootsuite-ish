import type { SecretRecord } from "../secrets/index.js";

/** Platforms the monorepo will eventually support. */
export type PlatformId =
  | "linkedin"
  | "facebook"
  | "instagram"
  | "x"
  | "youtube"
  | "tiktok";

export type PublishMedia = {
  /** Absolute path to a local media file. */
  filePath: string;
  mimeType: string;
  fileName: string;
  /** TikTok photo/carousel public URLs (PULL_FROM_URL). */
  photoUrls?: string[];
};

export type PublishInput = {
  caption: string;
  /**
   * Optional title (YouTube). When omitted, adapters may derive from caption.
   */
  title?: string;
  /** Convenience single-file media (LinkedIn / single image). */
  media?: PublishMedia;
  /**
   * Multi-file media. X: up to 4 images, or one video.
   * Prefer this when more than one file is attached.
   */
  mediaItems?: PublishMedia[];
  /** Platform account id / person id / channel id (not the local SQLite row id). */
  externalAccountId: string;
  accessToken: string;
  /**
   * Optional Meta destination metadata from the account row / secrets vault
   * (page id for IG, personal vs page, etc.).
   */
  meta?: {
    destinationKind?: "page" | "personal" | "instagram";
    pageId?: string;
    metaUserId?: string;
  };
};

/** Selectable destination after a Meta Facebook Login. */
export type MetaDestination = {
  id: string;
  kind: "page" | "personal" | "instagram";
  platform: "facebook" | "instagram";
  accountId: string;
  displayName: string;
  /** Page access token when kind is page/instagram; user token for personal. */
  accessToken: string;
  pageId?: string;
  igUsername?: string;
  metaUserId: string;
  metaUserName: string;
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

export type OAuthDestinationChoice = {
  id: string;
  displayName: string;
  meta?: Record<string, unknown>;
};

/**
 * OAuth finish either connects immediately (one identity) or asks the UI to
 * pick a destination (YouTube channels, later Meta Pages).
 */
export type OAuthFinishResult =
  | { kind: "connected"; profile: ConnectedProfile }
  | {
      kind: "choose_destination";
      platform: PlatformId;
      sessionId: string;
      destinations: OAuthDestinationChoice[];
      hint?: string;
    };

/**
 * One adapter per network. OAuth + publish share this contract so the
 * scheduler and publish-now use the same code path.
 */
export interface PlatformAdapter {
  readonly platform: PlatformId;
  readonly displayName: string;
  /** Human-facing capability notes for Setup / compose. */
  readonly capabilities: {
    text: boolean;
    singleImage: boolean;
    video: boolean;
    /** True when the platform accepts multiple images in one post (X: up to 4). */
    carousel: boolean;
  };

  startOAuth(input: { redirectUri: string }): Promise<OAuthStartResult>;
  finishOAuth(input: OAuthCallbackInput): Promise<OAuthFinishResult>;
  /**
   * Complete a `choose_destination` OAuth session by selecting one destination.
   * Only required for adapters that return that finish kind.
   */
  selectDestination?(input: {
    sessionId: string;
    destinationId: string;
  }): Promise<ConnectedProfile>;
  publish(input: PublishInput): Promise<PublishResult>;
}

/** Resolve media list from publish input (mediaItems wins, else single media). */
export function resolvePublishMedia(input: PublishInput): PublishMedia[] {
  if (input.mediaItems && input.mediaItems.length > 0) {
    return input.mediaItems;
  }
  if (input.media) {
    return [input.media];
  }
  return [];
}
