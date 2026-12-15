import type { PlatformId } from "../platforms/types.js";
import { getPlatformConstraints } from "./platformConstraints.js";
import type { CarouselPack, MediaAsset } from "./types.js";

/**
 * Pack a media set into a platform-shaped carousel (or primary single image).
 * LinkedIn publish-now still uses `primary` only; multi-image upload wires later.
 */
export function packCarouselForPlatform(
  assets: MediaAsset[],
  platform: PlatformId,
): CarouselPack {
  const constraints = getPlatformConstraints(platform);
  const notes: string[] = [];
  const images = assets.filter((a) => a.kind === "image");

  if (!constraints.carousel.supported) {
    const primary = images[0] ?? assets[0] ?? null;
    if (assets.length > 1) {
      notes.push(
        `${constraints.displayName} does not support carousels; using first item only.`,
      );
    }
    return {
      platform,
      items: [],
      primary,
      truncated: assets.length > 1,
      notes,
    };
  }

  if (assets.length < 2) {
    return {
      platform,
      items: [],
      primary: images[0] ?? assets[0] ?? null,
      truncated: false,
      notes: assets.length === 1 ? ["Single image — carousel packing not applied."] : [],
    };
  }

  const source = constraints.carousel.imagesOnly ? images : assets;
  if (constraints.carousel.imagesOnly && images.length < assets.length) {
    notes.push("Non-image items omitted for this platform's carousel rules.");
  }

  const max = constraints.carousel.maxItems;
  const truncated = source.length > max;
  if (truncated) {
    notes.push(`Truncated to ${max} items (had ${source.length}).`);
  }

  const items = source.slice(0, max);
  if (items.length < constraints.carousel.minItems) {
    notes.push(
      `Only ${items.length} eligible items; need ${constraints.carousel.minItems} for a carousel.`,
    );
    return {
      platform,
      items: [],
      primary: items[0] ?? null,
      truncated,
      notes,
    };
  }

  return {
    platform,
    items,
    primary: items[0] ?? null,
    truncated,
    notes,
  };
}

export function packCarouselsForPlatforms(
  assets: MediaAsset[],
  platforms: PlatformId[],
): CarouselPack[] {
  return platforms.map((platform) => packCarouselForPlatform(assets, platform));
}

/**
 * Resolve which local file paths a destination should publish today.
 * LinkedIn (and any single-image path): first packed primary only.
 * Carousel-capable destinations: all packed items when length ≥ 2.
 */
export function resolvePublishMediaPaths(
  assets: MediaAsset[],
  platform: PlatformId,
  options?: { forceSingleImage?: boolean },
): { paths: string[]; pack: CarouselPack } {
  const pack = packCarouselForPlatform(assets, platform);
  if (options?.forceSingleImage || pack.items.length < 2) {
    return {
      paths: pack.primary ? [pack.primary.storedPath] : [],
      pack,
    };
  }
  return {
    paths: pack.items.map((item) => item.storedPath),
    pack,
  };
}
