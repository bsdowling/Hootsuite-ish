import { randomBytes } from "node:crypto";
import type { PlatformId } from "./types.js";

type PendingOAuth = {
  platform: PlatformId;
  createdAt: number;
  /** PKCE code_verifier when the platform requires it (X). */
  codeVerifier?: string;
};

const TTL_MS = 15 * 60 * 1000;
const pending = new Map<string, PendingOAuth>();

function prune(): void {
  const now = Date.now();
  for (const [state, value] of pending) {
    if (now - value.createdAt > TTL_MS) {
      pending.delete(state);
    }
  }
}

export function createOAuthState(
  platform: PlatformId,
  extras?: { codeVerifier?: string },
): string {
  prune();
  const state = randomBytes(24).toString("hex");
  pending.set(state, {
    platform,
    createdAt: Date.now(),
    codeVerifier: extras?.codeVerifier,
  });
  return state;
}

export function consumeOAuthState(
  state: string,
  expectedPlatform: PlatformId,
): { ok: true; codeVerifier?: string } | { ok: false } {
  prune();
  const entry = pending.get(state);
  if (!entry) {
    return { ok: false };
  }
  pending.delete(state);
  if (entry.platform !== expectedPlatform) {
    return { ok: false };
  }
  return { ok: true, codeVerifier: entry.codeVerifier };
}
