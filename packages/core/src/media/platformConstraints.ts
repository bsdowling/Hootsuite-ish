import type { PlatformId } from "../platforms/types.js";
import type { PlatformMediaConstraints } from "./types.js";

const IMAGE_COMMON = ["image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp"];
const VIDEO_COMMON = ["video/mp4", "video/quicktime", "video/webm"];

/**
 * Exact numbers live here so UI copy and validation can update without redesign.
 * Soft aspect hints are UX-only; hard fails use size/duration/mime/count.
 */
export const PLATFORM_CONSTRAINTS: Record<PlatformId, PlatformMediaConstraints> = {
  linkedin: {
    platform: "linkedin",
    displayName: "LinkedIn",
    textOnly: true,
    image: {
      maxBytes: 10 * 1024 * 1024,
      maxWidth: 6012,
      maxHeight: 6012,
      allowedMimeTypes: IMAGE_COMMON,
      aspectHint: "1:1 or 1.91:1 work well in feed",
    },
    video: {
      maxBytes: 5 * 1024 * 1024 * 1024,
      maxWidth: 4096,
      maxHeight: 2304,
      maxDurationSec: 10 * 60,
      allowedMimeTypes: ["video/mp4", "video/quicktime"],
      aspectHint: "16:9 or 1:1 preferred",
    },
    carousel: {
      supported: true,
      maxItems: 20,
      minItems: 2,
      imagesOnly: true,
    },
  },
  instagram: {
    platform: "instagram",
    displayName: "Instagram",
    textOnly: false,
    image: {
      maxBytes: 8 * 1024 * 1024,
      maxWidth: 1440,
      maxHeight: 1800,
      minWidth: 320,
      allowedMimeTypes: ["image/jpeg", "image/jpg", "image/png"],
      aspectHint: "Feed 4:5–1.91:1; square is safest",
    },
    video: {
      maxBytes: 100 * 1024 * 1024,
      maxWidth: 1920,
      maxHeight: 1920,
      maxDurationSec: 90,
      minDurationSec: 3,
      allowedMimeTypes: ["video/mp4", "video/quicktime"],
      aspectHint: "Reels 9:16; feed 4:5–16:9",
    },
    carousel: {
      supported: true,
      maxItems: 10,
      minItems: 2,
      imagesOnly: false,
    },
  },
  facebook: {
    platform: "facebook",
    displayName: "Facebook",
    textOnly: true,
    image: {
      maxBytes: 10 * 1024 * 1024,
      maxWidth: 8192,
      maxHeight: 8192,
      allowedMimeTypes: IMAGE_COMMON,
      aspectHint: "1.91:1 link preview; square for album posts",
    },
    video: {
      maxBytes: 10 * 1024 * 1024 * 1024,
      maxWidth: 3840,
      maxHeight: 2160,
      maxDurationSec: 240 * 60,
      allowedMimeTypes: VIDEO_COMMON,
      aspectHint: "16:9 preferred for feed video",
    },
    carousel: {
      supported: true,
      maxItems: 10,
      minItems: 2,
      imagesOnly: true,
    },
  },
  x: {
    platform: "x",
    displayName: "X",
    textOnly: true,
    image: {
      maxBytes: 5 * 1024 * 1024,
      maxWidth: 4096,
      maxHeight: 4096,
      allowedMimeTypes: ["image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp"],
      aspectHint: "Up to 4 images; not a true carousel",
    },
    video: {
      maxBytes: 512 * 1024 * 1024,
      maxWidth: 1920,
      maxHeight: 1920,
      maxDurationSec: 140,
      allowedMimeTypes: ["video/mp4", "video/quicktime"],
      aspectHint: "Single video; no multi-video",
    },
    carousel: {
      supported: true,
      maxItems: 4,
      minItems: 2,
      imagesOnly: true,
    },
  },
  youtube: {
    platform: "youtube",
    displayName: "YouTube",
    textOnly: false,
    image: null,
    video: {
      maxBytes: 256 * 1024 * 1024 * 1024,
      maxWidth: 7680,
      maxHeight: 4320,
      maxDurationSec: 12 * 60 * 60,
      allowedMimeTypes: ["video/mp4", "video/quicktime", "video/webm", "video/x-matroska"],
      aspectHint: "16:9 primary; Shorts 9:16",
    },
    carousel: {
      supported: false,
      maxItems: 0,
      minItems: 0,
      imagesOnly: true,
    },
  },
  tiktok: {
    platform: "tiktok",
    displayName: "TikTok",
    textOnly: false,
    image: {
      maxBytes: 20 * 1024 * 1024,
      maxWidth: 1920,
      maxHeight: 1920,
      allowedMimeTypes: ["image/jpeg", "image/jpg", "image/png", "image/webp"],
      aspectHint: "Photo mode is secondary; 9:16 preferred",
    },
    video: {
      maxBytes: 4 * 1024 * 1024 * 1024,
      maxWidth: 1920,
      maxHeight: 1920,
      maxDurationSec: 10 * 60,
      minDurationSec: 3,
      allowedMimeTypes: ["video/mp4", "video/quicktime", "video/webm"],
      aspectHint: "9:16 primary path",
    },
    carousel: {
      supported: true,
      maxItems: 35,
      minItems: 2,
      imagesOnly: true,
    },
  },
};

export function getPlatformConstraints(
  platform: PlatformId,
): PlatformMediaConstraints {
  return PLATFORM_CONSTRAINTS[platform];
}

export function listPlatformConstraints(): PlatformMediaConstraints[] {
  return Object.values(PLATFORM_CONSTRAINTS);
}
