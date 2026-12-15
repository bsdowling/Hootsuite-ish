import { randomBytes } from "node:crypto";
import type { SecretRecord } from "../../secrets/index.js";
import type { OAuthDestinationChoice } from "../types.js";

export type PendingYouTubeSession = {
  id: string;
  createdAt: number;
  token: SecretRecord;
  scopes: string[];
  destinations: OAuthDestinationChoice[];
  googleAccountHint?: string;
};

const TTL_MS = 30 * 60 * 1000;
const sessions = new Map<string, PendingYouTubeSession>();

function prune(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.createdAt > TTL_MS) {
      sessions.delete(id);
    }
  }
}

export function createYouTubePendingSession(input: {
  token: SecretRecord;
  scopes: string[];
  destinations: OAuthDestinationChoice[];
  googleAccountHint?: string;
}): PendingYouTubeSession {
  prune();
  const session: PendingYouTubeSession = {
    id: randomBytes(16).toString("hex"),
    createdAt: Date.now(),
    token: input.token,
    scopes: input.scopes,
    destinations: input.destinations,
    googleAccountHint: input.googleAccountHint,
  };
  sessions.set(session.id, session);
  return session;
}

export function getYouTubePendingSession(sessionId: string): PendingYouTubeSession | null {
  prune();
  return sessions.get(sessionId) ?? null;
}

export function consumeYouTubePendingSession(
  sessionId: string,
): PendingYouTubeSession | null {
  prune();
  const session = sessions.get(sessionId);
  if (!session) {
    return null;
  }
  sessions.delete(sessionId);
  return session;
}
