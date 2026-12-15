import { randomUUID } from "node:crypto";
import { getMetaConfig, type MetaAppConfig } from "../../config.js";
import type {
  OAuthCallbackInput,
  OAuthFinishResult,
  OAuthStartResult,
  PlatformAdapter,
  PublishInput,
  PublishMedia,
  PublishResult,
} from "../types.js";
import { createInstagramPublish } from "./client.js";

function collectMedia(input: PublishInput): PublishMedia[] {
  if (input.mediaItems?.length) {
    return input.mediaItems;
  }
  if (input.media) {
    return [input.media];
  }
  return [];
}

async function mockPublish(input: PublishInput): Promise<PublishResult> {
  const media = collectMedia(input);
  if (media.length === 0) {
    throw new Error(
      "Instagram requires image, carousel, or Reel media. Personal Instagram accounts are not supported via the API.",
    );
  }
  const kind =
    media.length > 1
      ? "carousel"
      : media[0]?.mimeType.startsWith("video/")
        ? "reel"
        : "image";
  return {
    externalPostId: `ig_mock_${kind}_${randomUUID()}`,
    raw: {
      mock: true,
      kind,
      caption: input.caption,
      mediaCount: media.length,
    },
  };
}

/**
 * Instagram Graph publish adapter. Auth is Meta Facebook Login (see FacebookAdapter);
 * destinations are enabled after OAuth via the Meta destination picker.
 */
export class InstagramAdapter implements PlatformAdapter {
  readonly platform = "instagram" as const;
  readonly displayName = "Instagram";
  readonly capabilities = {
    text: false,
    singleImage: true,
    video: true,
    carousel: true,
  };

  constructor(private readonly getConfig: () => MetaAppConfig = getMetaConfig) {}

  async startOAuth(_input: { redirectUri: string }): Promise<OAuthStartResult> {
    throw new Error(
      "Instagram uses Meta Facebook Login. Use Add Facebook account, then enable linked Professional IG destinations. Personal Instagram is not supported via the API.",
    );
  }

  async finishOAuth(_input: OAuthCallbackInput): Promise<OAuthFinishResult> {
    throw new Error(
      "Instagram uses Meta Facebook Login. Use Add Facebook account, then enable linked Professional IG destinations.",
    );
  }

  async publish(input: PublishInput): Promise<PublishResult> {
    const config = this.getConfig();
    if (config.mock || input.accessToken.startsWith("mock-")) {
      return mockPublish(input);
    }

    const pageId = input.meta?.pageId;
    if (!pageId) {
      throw new Error(
        "Instagram destination is missing its linked Facebook Page id. Reconnect via Add Facebook account.",
      );
    }

    const media = collectMedia(input);
    const result = await createInstagramPublish({
      config,
      igUserId: input.externalAccountId,
      pageId,
      accessToken: input.accessToken,
      caption: input.caption,
      mediaItems: media,
    });
    return { externalPostId: result.id };
  }
}

export function createInstagramAdapter(): InstagramAdapter {
  return new InstagramAdapter();
}
