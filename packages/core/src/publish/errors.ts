export type PublishErrorKind = "auth" | "transient" | "permanent";

export class PublishError extends Error {
  readonly kind: PublishErrorKind;
  readonly reconnectHint: boolean;

  constructor(
    message: string,
    kind: PublishErrorKind,
    options?: { reconnectHint?: boolean; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "PublishError";
    this.kind = kind;
    this.reconnectHint = options?.reconnectHint ?? kind === "auth";
  }
}

const AUTH_PATTERNS = [
  /\b401\b/,
  /\b403\b/,
  /unauthorized/i,
  /invalid.?token/i,
  /expired.?token/i,
  /token.?missing/i,
  /revoked/i,
  /reconnect/i,
  /insufficient.?scope/i,
  /access.?denied/i,
  /not.?authorized/i,
];

const TRANSIENT_PATTERNS = [
  /\b429\b/,
  /\b5\d\d\b/,
  /rate.?limit/i,
  /timeout/i,
  /timed.?out/i,
  /ECONNRESET/i,
  /ECONNREFUSED/i,
  /ENOTFOUND/i,
  /ETIMEDOUT/i,
  /network/i,
  /temporarily/i,
  /unavailable/i,
  /try.?again/i,
];

export function classifyPublishFailure(err: unknown): {
  kind: PublishErrorKind;
  message: string;
  reconnectHint: boolean;
} {
  if (err instanceof PublishError) {
    return {
      kind: err.kind,
      message: err.message,
      reconnectHint: err.reconnectHint,
    };
  }

  const message = err instanceof Error ? err.message : String(err);
  if (AUTH_PATTERNS.some((pattern) => pattern.test(message))) {
    return {
      kind: "auth",
      message: `${message} Reconnect the account and try again.`,
      reconnectHint: true,
    };
  }
  if (TRANSIENT_PATTERNS.some((pattern) => pattern.test(message))) {
    return { kind: "transient", message, reconnectHint: false };
  }
  return { kind: "permanent", message, reconnectHint: false };
}

/** Exponential backoff: 30s, 2m, 8m, 32m (capped). */
export function computeBackoffMs(attemptCount: number): number {
  const baseMs = 30_000;
  const exp = Math.max(0, attemptCount - 1);
  return Math.min(baseMs * 4 ** exp, 32 * 60_000);
}

export const MAX_PUBLISH_ATTEMPTS = 5;
