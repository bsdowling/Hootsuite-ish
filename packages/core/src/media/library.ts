import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, join, relative } from "node:path";
import { defaultDataDir } from "../paths.js";
import { probeMediaFile } from "./probe.js";
import type { MediaAsset, MediaKind } from "./types.js";

const MANIFEST_NAME = "library.json";

type ManifestFile = {
  version: 1;
  assets: MediaAsset[];
};

function mediaRoot(dataDir?: string): string {
  const root = join(dataDir ?? defaultDataDir(), "media");
  mkdirSync(root, { recursive: true });
  mkdirSync(join(root, "originals"), { recursive: true });
  mkdirSync(join(root, "derived"), { recursive: true });
  return root;
}

function manifestPath(dataDir?: string): string {
  return join(mediaRoot(dataDir), MANIFEST_NAME);
}

function readManifest(dataDir?: string): ManifestFile {
  const path = manifestPath(dataDir);
  if (!existsSync(path)) {
    return { version: 1, assets: [] };
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as ManifestFile;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.assets)) {
      return { version: 1, assets: [] };
    }
    return parsed;
  } catch {
    return { version: 1, assets: [] };
  }
}

function writeManifest(manifest: ManifestFile, dataDir?: string): void {
  writeFileSync(manifestPath(dataDir), JSON.stringify(manifest, null, 2), "utf8");
}

function extensionFor(mimeType: string, fileName: string): string {
  const fromName = extname(fileName);
  if (fromName) {
    return fromName.toLowerCase();
  }
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return ".png";
  if (lower.includes("webp")) return ".webp";
  if (lower.includes("gif")) return ".gif";
  if (lower.includes("jpeg") || lower.includes("jpg")) return ".jpg";
  if (lower.includes("mp4")) return ".mp4";
  if (lower.includes("quicktime")) return ".mov";
  if (lower.includes("webm")) return ".webm";
  return "";
}

function guessMimeFromName(fileName: string): string {
  const ext = extname(fileName).toLowerCase();
  switch (ext) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".mp4":
      return "video/mp4";
    case ".mov":
      return "video/quicktime";
    case ".webm":
      return "video/webm";
    default:
      return "application/octet-stream";
  }
}

/**
 * Ingest bytes into the local media library: hash, store original, probe.
 * Dedupes by content hash — returns the existing asset when present.
 */
export async function ingestMediaBytes(input: {
  bytes: Buffer;
  mimeType?: string;
  fileName: string;
  dataDir?: string;
}): Promise<MediaAsset> {
  const hash = createHash("sha256").update(input.bytes).digest("hex");
  const manifest = readManifest(input.dataDir);
  const existing = manifest.assets.find((asset) => asset.hash === hash);
  if (existing && existsSync(existing.storedPath)) {
    return existing;
  }

  const mimeType =
    input.mimeType && input.mimeType !== "application/octet-stream"
      ? input.mimeType
      : guessMimeFromName(input.fileName);

  const root = mediaRoot(input.dataDir);
  const ext = extensionFor(mimeType, input.fileName);
  const id = `media_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const storedName = `${hash.slice(0, 16)}-${id}${ext}`;
  const relativePath = join("originals", storedName);
  const storedPath = join(root, relativePath);
  writeFileSync(storedPath, input.bytes);

  const probe = await probeMediaFile({
    filePath: storedPath,
    mimeType,
    sizeBytes: input.bytes.byteLength,
  });

  const asset: MediaAsset = {
    id,
    hash,
    originalName: basename(input.fileName) || storedName,
    storedPath,
    relativePath: relativePath.replaceAll("\\", "/"),
    mimeType,
    kind: probe.kind,
    sizeBytes: input.bytes.byteLength,
    createdAt: new Date().toISOString(),
    probe,
  };

  const withoutDup = manifest.assets.filter((a) => a.hash !== hash);
  writeManifest({ version: 1, assets: [asset, ...withoutDup] }, input.dataDir);
  return asset;
}

export function listMediaLibrary(dataDir?: string): MediaAsset[] {
  return readManifest(dataDir).assets;
}

export function getMediaAsset(id: string, dataDir?: string): MediaAsset | null {
  return readManifest(dataDir).assets.find((asset) => asset.id === id) ?? null;
}

export function getMediaAssetsByIds(
  ids: string[],
  dataDir?: string,
): MediaAsset[] {
  const byId = new Map(listMediaLibrary(dataDir).map((a) => [a.id, a]));
  return ids
    .map((id) => byId.get(id))
    .filter((asset): asset is MediaAsset => Boolean(asset));
}

/** Absolute path for a derived (transcoded) file — created only when a publish path needs it. */
export function derivedMediaPath(input: {
  assetId: string;
  suffix: string;
  dataDir?: string;
}): string {
  const root = mediaRoot(input.dataDir);
  return join(root, "derived", `${input.assetId}-${input.suffix}`);
}

export function mediaLibraryStats(dataDir?: string): {
  originalsCount: number;
  derivedCount: number;
  root: string;
} {
  const root = mediaRoot(dataDir);
  const originals = readdirSync(join(root, "originals")).filter((n) => !n.startsWith("."));
  const derivedDir = join(root, "derived");
  const derived = existsSync(derivedDir)
    ? readdirSync(derivedDir).filter((n) => !n.startsWith("."))
    : [];
  return {
    originalsCount: originals.length,
    derivedCount: derived.length,
    root: relative(dataDir ?? defaultDataDir(), root) || "media",
  };
}

export function summarizeMediaKind(assets: MediaAsset[]): MediaKind | "mixed" | "none" {
  if (assets.length === 0) return "none";
  const kinds = new Set(assets.map((a) => a.kind));
  if (kinds.size === 1) {
    return assets[0]!.kind;
  }
  return "mixed";
}
