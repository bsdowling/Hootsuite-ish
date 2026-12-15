/**
 * Offline verification of local media ingest, probe, constraints, and carousel packing.
 * Runs once with ffprobe (if available) and once forced into fallback mode.
 * Run: pnpm --filter @hootsuite-ish/core verify:media-pipeline
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.js";
import { createDb } from "../db/index.js";
import {
  classifyMediaSet,
  ingestMediaBytes,
  isFfprobeAvailable,
  listMediaLibrary,
  mediaLibraryStats,
  packCarouselForPlatform,
  resolvePublishMediaPaths,
  setProbeBackendForTests,
  validateMediaForPlatform,
  validateMediaForPlatforms,
} from "../media.js";
import { EncryptedFileSecretsBackend } from "../secrets/index.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function runMode(label: string, backend: "ffprobe" | "fallback"): Promise<void> {
  const dataDir = mkdtempSync(join(tmpdir(), `hootsuite-ish-media-${label}-`));
  process.env.HOOTSUITE_ISH_DATA_DIR = dataDir;
  process.env.HOOTSUITE_ISH_LINKEDIN_MOCK = "1";
  process.env.HOOTSUITE_ISH_WEB_ORIGIN = "http://127.0.0.1:5173";
  setProbeBackendForTests(backend);

  const dbPath = join(dataDir, "app.db");
  const { db, sqlite } = createDb(dbPath);
  const secrets = new EncryptedFileSecretsBackend(dataDir);
  const app = createApp({ db, secrets, dbPath });

  try {
    const assetA = await ingestMediaBytes({
      bytes: TINY_PNG,
      mimeType: "image/png",
      fileName: "a.png",
      dataDir,
    });
    const assetB = await ingestMediaBytes({
      bytes: Buffer.concat([TINY_PNG, Buffer.from(label)]),
      mimeType: "image/png",
      fileName: "b.png",
      dataDir,
    });

    if (assetA.probe.probedWith !== backend && backend === "fallback") {
      throw new Error(`Expected fallback probe, got ${assetA.probe.probedWith}`);
    }
    if (backend === "ffprobe" && assetA.probe.probedWith !== "ffprobe") {
      throw new Error(`Expected ffprobe, got ${assetA.probe.probedWith}`);
    }
    if (backend === "ffprobe" && (!assetA.probe.width || !assetA.probe.height)) {
      throw new Error("ffprobe should report width/height for PNG");
    }

    const dedup = await ingestMediaBytes({
      bytes: TINY_PNG,
      mimeType: "image/png",
      fileName: "a-again.png",
      dataDir,
    });
    if (dedup.id !== assetA.id) {
      throw new Error("Expected hash dedupe to return the same asset id");
    }

    const library = listMediaLibrary(dataDir);
    if (library.length !== 2) {
      throw new Error(`Expected 2 library assets, got ${library.length}`);
    }

    const stats = mediaLibraryStats(dataDir);
    if (stats.derivedCount !== 0) {
      throw new Error("Derived folder should stay empty until a platform needs a transcode");
    }

    const set = classifyMediaSet([assetA, assetB]);
    if (set.kind !== "carousel") {
      throw new Error(`Expected carousel media set, got ${set.kind}`);
    }

    const linkedIn = validateMediaForPlatform(set, "linkedin");
    if (linkedIn.verdict === "unsupported") {
      throw new Error(`LinkedIn carousel should not be unsupported: ${linkedIn.reasons.join("; ")}`);
    }

    const youtube = validateMediaForPlatform(set, "youtube");
    if (youtube.verdict !== "unsupported") {
      throw new Error("YouTube should reject image carousel");
    }

    const pack = packCarouselForPlatform([assetA, assetB], "linkedin");
    if (pack.items.length !== 2 || !pack.primary) {
      throw new Error("LinkedIn carousel pack should keep both images");
    }

    const xPack = packCarouselForPlatform(
      [assetA, assetB, assetA, assetB, assetA],
      "x",
    );
    if (xPack.items.length !== 4 || !xPack.truncated) {
      throw new Error("X pack should truncate to 4 images");
    }

    const publishPaths = resolvePublishMediaPaths([assetA, assetB], "linkedin", {
      forceSingleImage: true,
    });
    if (publishPaths.paths.length !== 1 || publishPaths.paths[0] !== assetA.storedPath) {
      throw new Error("LinkedIn force-single should publish primary only");
    }

    const checks = validateMediaForPlatforms([assetA], [
      "linkedin",
      "instagram",
      "facebook",
      "x",
      "youtube",
      "tiktok",
    ]);
    const ytImage = checks.find((c) => c.platform === "youtube");
    if (ytImage?.verdict !== "unsupported") {
      throw new Error("YouTube should mark single image unsupported");
    }

    // HTTP surface: ingest + validate + LinkedIn mock publish with mediaIds
    const form = new FormData();
    form.append("files", new File([TINY_PNG], "http.png", { type: "image/png" }));
    const ingestRes = await app.request("http://127.0.0.1/api/media", {
      method: "POST",
      body: form,
    });
    const ingestBody = (await ingestRes.json()) as {
      assets?: Array<{ id: string }>;
      ffprobeAvailable?: boolean;
    };
    if (!ingestRes.ok || !ingestBody.assets?.[0]) {
      throw new Error(`API ingest failed: ${JSON.stringify(ingestBody)}`);
    }

    const validateRes = await app.request("http://127.0.0.1/api/media/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mediaIds: [ingestBody.assets[0].id],
        platforms: ["linkedin", "youtube"],
      }),
    });
    const validateBody = (await validateRes.json()) as {
      checks?: Array<{ platform: string; verdict: string }>;
    };
    if (!validateRes.ok || !validateBody.checks?.length) {
      throw new Error(`API validate failed: ${JSON.stringify(validateBody)}`);
    }

    const startRes = await app.request("http://127.0.0.1/api/oauth/linkedin/start");
    const start = (await startRes.json()) as { authorizationUrl: string };
    await app.request(start.authorizationUrl);
    const accountsRes = await app.request("http://127.0.0.1/api/accounts");
    const accountsBody = (await accountsRes.json()) as {
      accounts: Array<{ id: string }>;
    };
    const accountId = accountsBody.accounts[0]?.id;
    if (!accountId) {
      throw new Error("Expected mock LinkedIn account after OAuth");
    }

    const publishRes = await app.request("http://127.0.0.1/api/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accountId,
        caption: `Media pipeline ${label}`,
        mediaIds: [ingestBody.assets[0].id],
      }),
    });
    const publishBody = (await publishRes.json()) as { ok?: boolean; status?: string };
    if (!publishRes.ok || !publishBody.ok) {
      throw new Error(`Publish via mediaIds failed: ${JSON.stringify(publishBody)}`);
    }

    // Legacy multipart image field still works
    const imageForm = new FormData();
    imageForm.set("accountId", accountId);
    imageForm.set("caption", `Legacy image ${label}`);
    imageForm.set("image", new File([TINY_PNG], "legacy.png", { type: "image/png" }));
    const legacyRes = await app.request("http://127.0.0.1/api/publish", {
      method: "POST",
      body: imageForm,
    });
    const legacyBody = (await legacyRes.json()) as { ok?: boolean };
    if (!legacyRes.ok || !legacyBody.ok) {
      throw new Error(`Legacy image publish failed: ${JSON.stringify(legacyBody)}`);
    }

    console.log(`media pipeline verify (${label}): ok`, {
      probedWith: assetA.probe.probedWith,
      width: assetA.probe.width ?? null,
      height: assetA.probe.height ?? null,
      libraryCount: listMediaLibrary(dataDir).length,
      derivedCount: mediaLibraryStats(dataDir).derivedCount,
      ffprobeAvailableFlag: ingestBody.ffprobeAvailable,
    });
  } finally {
    setProbeBackendForTests(null);
    sqlite.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const ffprobe = await isFfprobeAvailable();
  if (ffprobe) {
    await runMode("ffprobe", "ffprobe");
  } else {
    console.log("ffprobe not on PATH — skipping native probe mode");
  }
  await runMode("fallback", "fallback");
  console.log("media pipeline verify: ok");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
