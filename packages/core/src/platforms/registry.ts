import { createLinkedInAdapter } from "./linkedin/adapter.js";
import { createTikTokAdapter } from "./tiktok/adapter.js";
import { createXAdapter } from "./x/adapter.js";
import { createYouTubeAdapter } from "./youtube/adapter.js";
import { createFacebookAdapter } from "./meta/facebook-adapter.js";
import { createInstagramAdapter } from "./meta/instagram-adapter.js";
import type { PlatformAdapter, PlatformId } from "./types.js";

const adapters: Partial<Record<PlatformId, PlatformAdapter>> = {
  linkedin: createLinkedInAdapter(),
  tiktok: createTikTokAdapter(),
  x: createXAdapter(),
  youtube: createYouTubeAdapter(),
  facebook: createFacebookAdapter(),
  instagram: createInstagramAdapter(),
};

export function getPlatformAdapter(platform: string): PlatformAdapter | null {
  return adapters[platform as PlatformId] ?? null;
}

export function listRegisteredAdapters(): PlatformAdapter[] {
  return Object.values(adapters).filter((a): a is PlatformAdapter => Boolean(a));
}
