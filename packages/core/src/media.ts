import { ingestMediaBytes } from "./media/library.js";

const ALLOWED_VIDEO_TYPES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/gif",
  "image/webp",
]);

export function assertAllowedImageMime(mimeType: string): void {
  const normalized = mimeType.toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(normalized)) {
    throw new Error(
      `Unsupported image type "${mimeType}". Use JPEG, PNG, GIF, or WebP.`,
    );
  }
}

/**
 * Legacy single-image save used by LinkedIn publish-now.
 * Delegates to the media library (hash + originals + probe).
 */
export async function saveUploadedImage(input: {
  bytes: Buffer;
  mimeType: string;
  fileName: string;
  dataDir?: string;
}): Promise<{
  absolutePath: string;
  mimeType: string;
  fileName: string;
  assetId: string;
  hash: string;
}> {
  assertAllowedImageMime(input.mimeType);
  const asset = await ingestMediaBytes(input);
  return {
    absolutePath: asset.storedPath,
    mimeType: asset.mimeType,
    fileName: asset.originalName || input.fileName,
    assetId: asset.id,
    hash: asset.hash,
  };
}

export * from "./media/index.js";


export function assertAllowedVideoMime(mimeType: string): void {
  const normalized = mimeType.toLowerCase();
  if (!ALLOWED_VIDEO_TYPES.has(normalized)) {
    throw new Error(
      `Unsupported video type "${mimeType}". Use MP4 (preferred), QuickTime, or WebM.`,
    );
  }
}

export async function saveUploadedVideo(input: {
  bytes: Buffer;
  mimeType: string;
  fileName: string;
  dataDir?: string;
}): Promise<{
  absolutePath: string;
  mimeType: string;
  fileName: string;
  assetId: string;
  hash: string;
}> {
  assertAllowedVideoMime(input.mimeType);
  const asset = await ingestMediaBytes(input);
  return {
    absolutePath: asset.storedPath,
    mimeType: asset.mimeType,
    fileName: asset.originalName || input.fileName,
    assetId: asset.id,
    hash: asset.hash,
  };
}


/** Image or video upload used by Meta multi-file publish. */
export async function saveUploadedMedia(input: {
  bytes: Buffer;
  mimeType: string;
  fileName: string;
  dataDir?: string;
}): Promise<{
  absolutePath: string;
  mimeType: string;
  fileName: string;
  assetId: string;
  hash: string;
}> {
  const mime = input.mimeType.toLowerCase();
  if (mime.startsWith("video/")) {
    return saveUploadedVideo(input);
  }
  return saveUploadedImage(input);
}
