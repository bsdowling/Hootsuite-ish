import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { MediaKind, ProbeBackend, ProbeResult } from "./types.js";

const execFileAsync = promisify(execFile);

let ffprobeAvailableCache: boolean | null = null;

export async function isFfprobeAvailable(): Promise<boolean> {
  if (ffprobeAvailableCache !== null) {
    return ffprobeAvailableCache;
  }
  try {
    await execFileAsync("ffprobe", ["-version"], { timeout: 5_000 });
    ffprobeAvailableCache = true;
  } catch {
    ffprobeAvailableCache = false;
  }
  return ffprobeAvailableCache;
}

/** Test helper — reset cached probe availability. */
export function resetFfprobeAvailabilityCache(): void {
  ffprobeAvailableCache = null;
}

/** Force probe backend for tests (null = auto-detect). */
let forceBackend: ProbeBackend | null = null;

export function setProbeBackendForTests(backend: ProbeBackend | null): void {
  forceBackend = backend;
  if (backend === "fallback") {
    ffprobeAvailableCache = false;
  } else if (backend === "ffprobe") {
    ffprobeAvailableCache = true;
  } else {
    ffprobeAvailableCache = null;
  }
}

function mimeToKind(mimeType: string): MediaKind {
  const lower = mimeType.toLowerCase();
  if (lower.startsWith("image/")) {
    return "image";
  }
  if (lower.startsWith("video/")) {
    return "video";
  }
  return "unknown";
}

function fallbackProbe(input: {
  mimeType: string;
  sizeBytes: number;
  notes?: string[];
}): ProbeResult {
  return {
    kind: mimeToKind(input.mimeType),
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    probedWith: "fallback",
    notes: [
      ...(input.notes ?? []),
      "ffprobe unavailable — using mime/size only (no duration or resolution).",
    ],
  };
}

type FfprobeJson = {
  format?: {
    duration?: string;
    format_name?: string;
    size?: string;
  };
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    duration?: string;
  }>;
};

async function probeWithFfprobe(filePath: string, mimeType: string, sizeBytes: number): Promise<ProbeResult> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ],
    { timeout: 30_000, maxBuffer: 2 * 1024 * 1024 },
  );

  const parsed = JSON.parse(stdout) as FfprobeJson;
  const videoStream = parsed.streams?.find((s) => s.codec_type === "video");
  const imageStream =
    videoStream ??
    parsed.streams?.find((s) => s.codec_type === "video" || s.codec_type === "image");
  const stream = imageStream ?? parsed.streams?.[0];

  const durationRaw =
    parsed.format?.duration ?? stream?.duration ?? undefined;
  const durationSec = durationRaw ? Number.parseFloat(durationRaw) : undefined;

  // Prefer declared mime for stills (ffprobe often labels PNG/JPEG as a video stream).
  const kind: MediaKind = mimeType.startsWith("image/")
    ? "image"
    : mimeType.startsWith("video/")
      ? "video"
      : videoStream && durationSec !== undefined && durationSec > 0.5
        ? "video"
        : mimeToKind(mimeType);

  const notes: string[] = [];
  if (!stream?.width || !stream?.height) {
    notes.push("Could not read width/height from ffprobe streams.");
  }

  return {
    kind,
    mimeType,
    sizeBytes,
    width: stream?.width,
    height: stream?.height,
    durationSec:
      kind === "video" && durationSec !== undefined && Number.isFinite(durationSec)
        ? durationSec
        : undefined,
    codec: stream?.codec_name,
    container: parsed.format?.format_name,
    probedWith: "ffprobe",
    notes,
  };
}

export async function probeMediaFile(input: {
  filePath: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<ProbeResult> {
  const useFfprobe =
    forceBackend === "ffprobe" ||
    (forceBackend !== "fallback" && (await isFfprobeAvailable()));

  if (!useFfprobe) {
    return fallbackProbe({
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
    });
  }

  try {
    return await probeWithFfprobe(input.filePath, input.mimeType, input.sizeBytes);
  } catch (err) {
    return fallbackProbe({
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      notes: [
        `ffprobe failed: ${err instanceof Error ? err.message : "unknown error"}`,
      ],
    });
  }
}
