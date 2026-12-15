import type { PlatformId } from "../platforms/types.js";
import { getPlatformConstraints } from "./platformConstraints.js";
import type {
  MediaAsset,
  MediaConstraintCheck,
  MediaSet,
  MediaSetKind,
  PlatformMediaConstraints,
} from "./types.js";

export function classifyMediaSet(assets: MediaAsset[]): MediaSet {
  if (assets.length === 0) {
    return { assets, kind: "none" };
  }
  const kinds = new Set(assets.map((a) => a.kind));
  if (kinds.has("unknown")) {
    return { assets, kind: "mixed" };
  }
  if (kinds.has("video") && kinds.has("image")) {
    return { assets, kind: "mixed" };
  }
  if (kinds.has("video")) {
    return { assets, kind: assets.length === 1 ? "video" : "mixed" };
  }
  if (assets.length === 1) {
    return { assets, kind: "single_image" };
  }
  return { assets, kind: "carousel" };
}

function checkEmptySet(
  constraints: PlatformMediaConstraints,
): MediaConstraintCheck {
  if (constraints.textOnly) {
    return { platform: constraints.platform, verdict: "pass", reasons: [] };
  }
  return {
    platform: constraints.platform,
    verdict: "unsupported",
    reasons: [`${constraints.displayName} requires media (text-only is not supported).`],
  };
}

function checkSingleImage(
  asset: MediaAsset,
  constraints: PlatformMediaConstraints,
): MediaConstraintCheck {
  const image = constraints.image;
  if (!image) {
    return {
      platform: constraints.platform,
      verdict: "unsupported",
      reasons: [`${constraints.displayName} does not accept image posts.`],
    };
  }

  const reasons: string[] = [];
  let resizeNeeded = false;

  const mime = asset.mimeType.toLowerCase();
  if (!image.allowedMimeTypes.map((m) => m.toLowerCase()).includes(mime)) {
    return {
      platform: constraints.platform,
      verdict: "unsupported",
      reasons: [`MIME ${asset.mimeType} is not accepted by ${constraints.displayName}.`],
    };
  }

  if (asset.sizeBytes > image.maxBytes) {
    resizeNeeded = true;
    reasons.push(
      `File is ${(asset.sizeBytes / (1024 * 1024)).toFixed(1)} MB; max is ${(image.maxBytes / (1024 * 1024)).toFixed(0)} MB.`,
    );
  }

  const width = asset.probe.width;
  const height = asset.probe.height;
  if (width !== undefined && height !== undefined) {
    if (width > image.maxWidth || height > image.maxHeight) {
      resizeNeeded = true;
      reasons.push(
        `Resolution ${width}×${height} exceeds ${image.maxWidth}×${image.maxHeight}.`,
      );
    }
    if (image.minWidth && width < image.minWidth) {
      return {
        platform: constraints.platform,
        verdict: "unsupported",
        reasons: [`Width ${width}px is below minimum ${image.minWidth}px.`],
      };
    }
    if (image.minHeight && height < image.minHeight) {
      return {
        platform: constraints.platform,
        verdict: "unsupported",
        reasons: [`Height ${height}px is below minimum ${image.minHeight}px.`],
      };
    }
  } else if (asset.probe.probedWith === "fallback") {
    reasons.push("Resolution unknown without ffprobe; size/MIME checks only.");
  }

  if (resizeNeeded) {
    return {
      platform: constraints.platform,
      verdict: "resize_needed",
      reasons,
      suggested: {
        maxWidth: image.maxWidth,
        maxHeight: image.maxHeight,
        maxBytes: image.maxBytes,
      },
    };
  }

  return {
    platform: constraints.platform,
    verdict: "pass",
    reasons,
  };
}

function checkVideo(
  asset: MediaAsset,
  constraints: PlatformMediaConstraints,
): MediaConstraintCheck {
  const video = constraints.video;
  if (!video) {
    return {
      platform: constraints.platform,
      verdict: "unsupported",
      reasons: [`${constraints.displayName} does not accept video posts.`],
    };
  }

  const reasons: string[] = [];
  let resizeNeeded = false;
  const mime = asset.mimeType.toLowerCase();
  if (!video.allowedMimeTypes.map((m) => m.toLowerCase()).includes(mime)) {
    return {
      platform: constraints.platform,
      verdict: "unsupported",
      reasons: [`MIME ${asset.mimeType} is not accepted by ${constraints.displayName}.`],
    };
  }

  if (asset.sizeBytes > video.maxBytes) {
    resizeNeeded = true;
    reasons.push(
      `File is ${(asset.sizeBytes / (1024 * 1024)).toFixed(1)} MB; max is ${(video.maxBytes / (1024 * 1024)).toFixed(0)} MB.`,
    );
  }

  const width = asset.probe.width;
  const height = asset.probe.height;
  if (width !== undefined && height !== undefined) {
    if (width > video.maxWidth || height > video.maxHeight) {
      resizeNeeded = true;
      reasons.push(
        `Resolution ${width}×${height} exceeds ${video.maxWidth}×${video.maxHeight}.`,
      );
    }
  } else if (asset.probe.probedWith === "fallback") {
    reasons.push("Resolution/duration unknown without ffprobe; size/MIME checks only.");
  }

  const duration = asset.probe.durationSec;
  if (duration !== undefined) {
    if (duration > video.maxDurationSec) {
      return {
        platform: constraints.platform,
        verdict: "unsupported",
        reasons: [
          ...reasons,
          `Duration ${duration.toFixed(1)}s exceeds max ${video.maxDurationSec}s.`,
        ],
      };
    }
    if (video.minDurationSec && duration < video.minDurationSec) {
      return {
        platform: constraints.platform,
        verdict: "unsupported",
        reasons: [
          ...reasons,
          `Duration ${duration.toFixed(1)}s is below minimum ${video.minDurationSec}s.`,
        ],
      };
    }
  }

  if (resizeNeeded) {
    return {
      platform: constraints.platform,
      verdict: "resize_needed",
      reasons,
      suggested: {
        maxWidth: video.maxWidth,
        maxHeight: video.maxHeight,
        maxBytes: video.maxBytes,
        maxDurationSec: video.maxDurationSec,
      },
    };
  }

  return { platform: constraints.platform, verdict: "pass", reasons };
}

function checkCarousel(
  assets: MediaAsset[],
  constraints: PlatformMediaConstraints,
): MediaConstraintCheck {
  const carousel = constraints.carousel;
  if (!carousel.supported) {
    return {
      platform: constraints.platform,
      verdict: "unsupported",
      reasons: [`${constraints.displayName} does not support multi-image carousels.`],
    };
  }

  if (assets.length < carousel.minItems) {
    return {
      platform: constraints.platform,
      verdict: "unsupported",
      reasons: [
        `Carousel needs at least ${carousel.minItems} items (got ${assets.length}).`,
      ],
    };
  }

  const reasons: string[] = [];
  let worst: MediaConstraintCheck["verdict"] = "pass";
  let suggested: MediaConstraintCheck["suggested"];

  if (assets.length > carousel.maxItems) {
    worst = "resize_needed";
    reasons.push(
      `${assets.length} items exceeds max ${carousel.maxItems}; extras will be dropped when packing.`,
    );
    suggested = { maxItems: carousel.maxItems };
  }

  if (carousel.imagesOnly && assets.some((a) => a.kind !== "image")) {
    return {
      platform: constraints.platform,
      verdict: "unsupported",
      reasons: [`${constraints.displayName} carousels are images-only.`],
    };
  }

  for (const asset of assets.slice(0, carousel.maxItems)) {
    const itemCheck =
      asset.kind === "video"
        ? checkVideo(asset, constraints)
        : checkSingleImage(asset, constraints);
    if (itemCheck.verdict === "unsupported") {
      return itemCheck;
    }
    if (itemCheck.verdict === "resize_needed") {
      worst = "resize_needed";
      reasons.push(...itemCheck.reasons.map((r) => `${asset.originalName}: ${r}`));
      suggested = { ...suggested, ...itemCheck.suggested };
    }
  }

  return {
    platform: constraints.platform,
    verdict: worst,
    reasons,
    suggested,
  };
}

export function validateMediaForPlatform(
  mediaSet: MediaSet | MediaAsset[],
  platform: PlatformId,
): MediaConstraintCheck {
  const set = Array.isArray(mediaSet) ? classifyMediaSet(mediaSet) : mediaSet;
  const constraints = getPlatformConstraints(platform);

  switch (set.kind) {
    case "none":
      return checkEmptySet(constraints);
    case "text":
      return checkEmptySet(constraints);
    case "single_image":
      return checkSingleImage(set.assets[0]!, constraints);
    case "video":
      return checkVideo(set.assets[0]!, constraints);
    case "carousel":
      return checkCarousel(set.assets, constraints);
    case "mixed":
      return {
        platform,
        verdict: "unsupported",
        reasons: [
          "Mixed image/video sets are not supported for a single destination publish yet.",
        ],
      };
    default: {
      const _exhaustive: never = set.kind;
      return _exhaustive;
    }
  }
}

export function validateMediaForPlatforms(
  mediaSet: MediaSet | MediaAsset[],
  platforms: PlatformId[],
): MediaConstraintCheck[] {
  return platforms.map((platform) => validateMediaForPlatform(mediaSet, platform));
}

export function mediaSetKindLabel(kind: MediaSetKind): string {
  switch (kind) {
    case "none":
      return "Text only";
    case "text":
      return "Text only";
    case "single_image":
      return "Single image";
    case "carousel":
      return "Carousel";
    case "video":
      return "Video";
    case "mixed":
      return "Mixed media";
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}
