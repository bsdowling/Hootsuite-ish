import type { PlatformId } from "./platformConstraints.js";

/**
 * Typed publish + OAuth contracts for the local API.
 *
 * Compose UI posts these shapes today. The oauth-linkedin worker (and later
 * adapters) should replace the 501 stubs in `app.ts` without changing callers.
 */

export type PublishMediaPayload = {
  kind: "image";
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Optional local path once media ingest exists; omitted for browser File picks. */
  localPath?: string;
};

export type PublishRequest = {
  caption: string;
  /** SQLite `accounts.id` values selected in compose. */
  accountIds: string[];
  media?: PublishMediaPayload;
};

export type PublishDestinationResult = {
  accountId: string;
  status: "published" | "failed" | "skipped";
  externalPostId?: string;
  error?: string;
};

export type PublishSuccessResponse = {
  ok: true;
  jobIds: string[];
  results: PublishDestinationResult[];
};

export type PublishErrorResponse = {
  ok: false;
  error: "not_implemented" | "validation_error" | "auth_required" | "publish_failed";
  message: string;
  details?: unknown;
};

export type PublishResponse = PublishSuccessResponse | PublishErrorResponse;

export type OAuthStartResponse =
  | {
      ok: true;
      platform: PlatformId;
      /** Browser URL to open for the OAuth dance. */
      authorizeUrl: string;
    }
  | {
      ok: false;
      error: "not_implemented" | "misconfigured" | "unknown_platform" | "use_facebook_login";
      platform?: PlatformId;
      message: string;
    };

export function isPublishRequest(value: unknown): value is PublishRequest {
  if (value == null || typeof value !== "object") return false;
  const body = value as Record<string, unknown>;
  if (typeof body.caption !== "string") return false;
  if (!Array.isArray(body.accountIds) || !body.accountIds.every((id) => typeof id === "string")) {
    return false;
  }
  if (body.media === undefined) return true;
  if (body.media == null || typeof body.media !== "object") return false;
  const media = body.media as Record<string, unknown>;
  return (
    media.kind === "image" &&
    typeof media.fileName === "string" &&
    typeof media.mimeType === "string" &&
    typeof media.sizeBytes === "number"
  );
}
