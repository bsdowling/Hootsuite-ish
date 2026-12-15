import type { PlatformId } from "../platforms/types.js";

export type MediaKind = "image" | "video" | "unknown";

export type ProbeBackend = "ffprobe" | "fallback";

export type ProbeResult = {
  kind: MediaKind;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationSec?: number;
  codec?: string;
  container?: string;
  probedWith: ProbeBackend;
  notes: string[];
};

export type MediaAsset = {
  id: string;
  /** SHA-256 of file bytes. */
  hash: string;
  originalName: string;
  /** Absolute path to the stored original under the media library. */
  storedPath: string;
  relativePath: string;
  mimeType: string;
  kind: MediaKind;
  sizeBytes: number;
  createdAt: string;
  probe: ProbeResult;
};

/** pass = ready as-is; resize_needed = within type but over size/dims; unsupported = wrong type or hard fail. */
export type ConstraintVerdict = "pass" | "resize_needed" | "unsupported";

export type MediaConstraintCheck = {
  platform: PlatformId;
  verdict: ConstraintVerdict;
  reasons: string[];
  suggested?: {
    maxWidth?: number;
    maxHeight?: number;
    maxBytes?: number;
    maxDurationSec?: number;
    maxItems?: number;
  };
};

export type ImageConstraints = {
  maxBytes: number;
  maxWidth: number;
  maxHeight: number;
  /** Inclusive lower bound when set (e.g. Instagram feed). */
  minWidth?: number;
  minHeight?: number;
  allowedMimeTypes: string[];
  /** Soft UX copy for aspect ratio guidance. */
  aspectHint?: string;
};

export type VideoConstraints = {
  maxBytes: number;
  maxWidth: number;
  maxHeight: number;
  maxDurationSec: number;
  minDurationSec?: number;
  allowedMimeTypes: string[];
  aspectHint?: string;
};

export type CarouselConstraints = {
  supported: boolean;
  maxItems: number;
  minItems: number;
  /** When true, only images (no mixing video). */
  imagesOnly: boolean;
};

export type PlatformMediaConstraints = {
  platform: PlatformId;
  displayName: string;
  textOnly: boolean;
  image: ImageConstraints | null;
  video: VideoConstraints | null;
  carousel: CarouselConstraints;
};

export type MediaSetKind = "none" | "text" | "single_image" | "carousel" | "video" | "mixed";

export type MediaSet = {
  assets: MediaAsset[];
  kind: MediaSetKind;
};

export type CarouselPack = {
  platform: PlatformId;
  /** Ordered assets for a multi-image post (empty when unsupported or N/A). */
  items: MediaAsset[];
  /** When platform only accepts one image today, the primary pick. */
  primary: MediaAsset | null;
  truncated: boolean;
  notes: string[];
};
