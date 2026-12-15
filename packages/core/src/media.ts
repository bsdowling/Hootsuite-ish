import { mkdirSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { defaultDataDir } from "./paths.js";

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

export function saveUploadedImage(input: {
  bytes: Buffer;
  mimeType: string;
  fileName: string;
  dataDir?: string;
}): { absolutePath: string; mimeType: string; fileName: string } {
  assertAllowedImageMime(input.mimeType);
  const mediaDir = join(input.dataDir ?? defaultDataDir(), "media");
  mkdirSync(mediaDir, { recursive: true });
  const ext =
    extname(input.fileName) ||
    (input.mimeType.includes("png")
      ? ".png"
      : input.mimeType.includes("webp")
        ? ".webp"
        : input.mimeType.includes("gif")
          ? ".gif"
          : ".jpg");
  const safeName = `${Date.now()}-${randomUUID()}${ext}`;
  const absolutePath = join(mediaDir, safeName);
  writeFileSync(absolutePath, input.bytes);
  return {
    absolutePath,
    mimeType: input.mimeType,
    fileName: input.fileName || safeName,
  };
}
