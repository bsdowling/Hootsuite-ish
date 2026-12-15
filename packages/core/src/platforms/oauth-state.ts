import { randomBytes } from "node:crypto";
import type { PlatformId } from "./types.js";

type PendingOAuth = {
  platform: PlatformId;
  createdAt: number;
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

export function createOAuthState(platform: PlatformId): string {
  prune();
  const state = randomBytes(24).toString("hex");
  pending.set(state, { platform, createdAt: Date.now() });
  return state;
}

export function consumeOAuthState(
  state: string,
  expectedPlatform: PlatformId,
): boolean {
  prune();
  const entry = pending.get(state);
  if (!entry) {
    return false;
  }
  pending.delete(state);
  return entry.platform === expectedPlatform;
}
