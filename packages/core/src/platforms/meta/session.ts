import { randomBytes } from "node:crypto";
import type { MetaDestination } from "../types.js";

export type MetaPendingSession = {
  id: string;
  metaUserId: string;
  metaUserName: string;
  userAccessToken: string;
  scopes: string[];
  expiresAt?: string;
  destinations: MetaDestination[];
  createdAt: number;
};

const TTL_MS = 30 * 60 * 1000;
const pending = new Map<string, MetaPendingSession>();

function prune(): void {
  const now = Date.now();
  for (const [id, value] of pending) {
    if (now - value.createdAt > TTL_MS) {
      pending.delete(id);
    }
  }
}

export function createMetaPendingSession(
  input: Omit<MetaPendingSession, "id" | "createdAt">,
): MetaPendingSession {
  prune();
  const id = randomBytes(16).toString("hex");
  const session: MetaPendingSession = {
    ...input,
    id,
    createdAt: Date.now(),
  };
  pending.set(id, session);
  return session;
}

export function getMetaPendingSession(id: string): MetaPendingSession | null {
  prune();
  return pending.get(id) ?? null;
}

export function consumeMetaPendingSession(id: string): MetaPendingSession | null {
  prune();
  const session = pending.get(id);
  if (!session) {
    return null;
  }
  pending.delete(id);
  return session;
}
