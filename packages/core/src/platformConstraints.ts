/**
 * Per-platform publish limits and capability flags.
 *
 * UI reads this module for preview/constraint hints so copy and numbers can
 * change without redesigning compose. Exact API limits may still drift —
 * keep values conservative and update here when adapters land.
 */

export type PlatformId =
  | "linkedin"
  | "instagram"
  | "tiktok"
  | "x"
  | "facebook"
  | "youtube";

export type MediaKind = "none" | "image" | "video" | "carousel";

export type PlatformSupports = {
  textOnly: boolean;
  image: boolean;
  video: boolean;
  carousel: boolean;
};

export type PlatformLimits = {
  maxCaptionLength: number;
  maxImages: number;
  maxVideoDurationSec: number | null;
  maxFileSizeMb: number;
  aspectRatioHint: string;
};

export type PlatformConstraint = {
  id: PlatformId;
  label: string;
  /** Day-one platforms listed; only LinkedIn is live for Milestone 1. */
  enabled: boolean;
  /** Shown when the platform row is disabled / stubbed in UI. */
  stubMessage: string | null;
  supports: PlatformSupports;
  limits: PlatformLimits;
};

export const PLATFORM_ORDER: PlatformId[] = [
  "linkedin",
  "facebook",
  "instagram",
  "x",
  "youtube",
  "tiktok",
];

export const platformConstraints: Record<PlatformId, PlatformConstraint> = {
  linkedin: {
    id: "linkedin",
    label: "LinkedIn",
    enabled: true,
    stubMessage: null,
    supports: {
      textOnly: true,
      image: true,
      video: true,
      carousel: true,
    },
    limits: {
      maxCaptionLength: 3000,
      maxImages: 9,
      maxVideoDurationSec: 10 * 60,
      maxFileSizeMb: 100,
      aspectRatioHint: "1:1 or 1.91:1 preferred for feed images",
    },
  },
  facebook: {
    id: "facebook",
    label: "Facebook",
    enabled: false,
    stubMessage: "Coming in Phase B (Meta). Connect Pages + personal targets later.",
    supports: {
      textOnly: true,
      image: true,
      video: true,
      carousel: true,
    },
    limits: {
      maxCaptionLength: 63_206,
      maxImages: 10,
      maxVideoDurationSec: 240 * 60,
      maxFileSizeMb: 1024,
      aspectRatioHint: "1:1 or 16:9 for feed; Reels prefer 9:16",
    },
  },
  instagram: {
    id: "instagram",
    label: "Instagram",
    enabled: false,
    stubMessage:
      "Coming in Phase B. Feed needs media (no text-only); connect via a Facebook Page linked to a Professional IG account.",
    supports: {
      textOnly: false,
      image: true,
      video: true,
      carousel: true,
    },
    limits: {
      maxCaptionLength: 2200,
      maxImages: 10,
      maxVideoDurationSec: 15 * 60,
      maxFileSizeMb: 100,
      aspectRatioHint: "1:1, 4:5, or 1.91:1 for feed; Reels 9:16",
    },
  },
  x: {
    id: "x",
    label: "X",
    enabled: false,
    stubMessage: "Coming in Phase C. Requires a paid X API tier for reliable posting.",
    supports: {
      textOnly: true,
      image: true,
      video: true,
      carousel: true,
    },
    limits: {
      maxCaptionLength: 280,
      maxImages: 4,
      maxVideoDurationSec: 140,
      maxFileSizeMb: 512,
      aspectRatioHint: "Up to 4 images (not an IG-style carousel)",
    },
  },
  youtube: {
    id: "youtube",
    label: "YouTube",
    enabled: false,
    stubMessage: "Coming in Phase C. Video upload is the primary path; community images are out of MVP.",
    supports: {
      textOnly: false,
      image: false,
      video: true,
      carousel: false,
    },
    limits: {
      maxCaptionLength: 5000,
      maxImages: 0,
      maxVideoDurationSec: null,
      maxFileSizeMb: 256 * 1024,
      aspectRatioHint: "16:9 recommended for standard uploads",
    },
  },
  tiktok: {
    id: "tiktok",
    label: "TikTok",
    enabled: false,
    stubMessage: "Coming in Phase D after sandbox + Content Posting API review.",
    supports: {
      textOnly: false,
      image: true,
      video: true,
      carousel: true,
    },
    limits: {
      maxCaptionLength: 2200,
      maxImages: 35,
      maxVideoDurationSec: 10 * 60,
      maxFileSizeMb: 1024,
      aspectRatioHint: "9:16 vertical video is the day-one focus",
    },
  },
};

export type DraftMediaSummary = {
  kind: MediaKind;
  imageCount: number;
  fileSizeMb?: number;
  videoDurationSec?: number;
};

export type ConstraintIssue = {
  level: "error" | "warning";
  message: string;
};

export type ConstraintEvaluation = {
  platformId: PlatformId;
  ok: boolean;
  issues: ConstraintIssue[];
};

export function listPlatformConstraints(): PlatformConstraint[] {
  return PLATFORM_ORDER.map((id) => platformConstraints[id]);
}

export function resolveMediaKind(imageCount: number, hasVideo: boolean): MediaKind {
  if (hasVideo) return "video";
  if (imageCount > 1) return "carousel";
  if (imageCount === 1) return "image";
  return "none";
}

export function evaluatePlatformConstraints(
  platform: PlatformConstraint,
  caption: string,
  media: DraftMediaSummary,
): ConstraintEvaluation {
  const issues: ConstraintIssue[] = [];

  if (!platform.enabled) {
    issues.push({
      level: "warning",
      message: platform.stubMessage ?? `${platform.label} is not available yet.`,
    });
  }

  if (caption.length > platform.limits.maxCaptionLength) {
    issues.push({
      level: "error",
      message: `Caption is ${caption.length} characters; ${platform.label} allows ${platform.limits.maxCaptionLength}.`,
    });
  }

  switch (media.kind) {
    case "none":
      if (!platform.supports.textOnly) {
        issues.push({
          level: "error",
          message: `${platform.label} does not support text-only posts — attach an image or video.`,
        });
      }
      break;
    case "image":
      if (!platform.supports.image) {
        issues.push({
          level: "error",
          message: `${platform.label} does not support single-image posts.`,
        });
      }
      break;
    case "carousel":
      if (!platform.supports.carousel) {
        issues.push({
          level: "error",
          message: `${platform.label} does not support multi-image carousels.`,
        });
      } else if (media.imageCount > platform.limits.maxImages) {
        issues.push({
          level: "error",
          message: `${platform.label} allows up to ${platform.limits.maxImages} images (you have ${media.imageCount}).`,
        });
      }
      break;
    case "video":
      if (!platform.supports.video) {
        issues.push({
          level: "error",
          message: `${platform.label} does not support video posts in this app yet.`,
        });
      }
      if (
        media.videoDurationSec != null &&
        platform.limits.maxVideoDurationSec != null &&
        media.videoDurationSec > platform.limits.maxVideoDurationSec
      ) {
        issues.push({
          level: "error",
          message: `Video is longer than ${platform.label}'s ~${platform.limits.maxVideoDurationSec}s limit.`,
        });
      }
      break;
    default: {
      const _exhaustive: never = media.kind;
      void _exhaustive;
      break;
    }
  }

  if (
    media.fileSizeMb != null &&
    media.fileSizeMb > platform.limits.maxFileSizeMb
  ) {
    issues.push({
      level: "error",
      message: `File is ~${media.fileSizeMb.toFixed(1)} MB; ${platform.label} limit is ${platform.limits.maxFileSizeMb} MB.`,
    });
  }

  const ok = !issues.some((issue) => issue.level === "error");
  return { platformId: platform.id, ok, issues };
}
