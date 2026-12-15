import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { defaultDataDir } from "../paths.js";

/**
 * Local secrets store (scaffold).
 *
 * ## How OAuth tokens will be stored
 *
 * - **Web / API (dev):** AES-256-GCM encrypted JSON file under `data/secrets.enc`.
 *   A machine-local key lives at `data/.secrets-key` (gitignored). Good enough
 *   for localhost; not a substitute for OS keychain on a shared machine.
 *
 * - **Desktop (Tauri):** Prefer OS keychain via Tauri plugins
 *   (`@tauri-apps/plugin-stronghold` or a keyring crate / `keytar` sidecar).
 *   The desktop shell should implement `SecretsBackend` and pass it into the
 *   API process, or expose IPC so the UI never writes tokens to SQLite.
 *
 * Account rows in SQLite keep only a `tokenRef` (opaque id). The actual
 * access/refresh tokens live exclusively in this secrets backend.
 */

export type SecretRecord = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  raw?: Record<string, unknown>;
};

export interface SecretsBackend {
  get(tokenRef: string): Promise<SecretRecord | null>;
  set(tokenRef: string, value: SecretRecord): Promise<void>;
  delete(tokenRef: string): Promise<void>;
  /** Human-readable backend id for health / setup UI. */
  readonly kind: "file-encrypted" | "os-keychain" | "stub";
}

type VaultFile = {
  version: 1;
  entries: Record<string, string>;
};

function deriveKey(rawKey: Buffer): Buffer {
  return createHash("sha256").update(rawKey).digest();
}

function loadOrCreateKey(dataDir: string): Buffer {
  const keyPath = join(dataDir, ".secrets-key");
  if (existsSync(keyPath)) {
    return Buffer.from(readFileSync(keyPath, "utf8").trim(), "hex");
  }
  mkdirSync(dataDir, { recursive: true });
  const key = randomBytes(32);
  writeFileSync(keyPath, key.toString("hex"), { mode: 0o600 });
  return key;
}

function encrypt(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(key), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64");
}

function decrypt(payload: string, key: Buffer): string {
  const buf = Buffer.from(payload, "base64");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(key), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

/**
 * Encrypted-at-rest file vault used until desktop keychain wiring lands.
 */
export class EncryptedFileSecretsBackend implements SecretsBackend {
  readonly kind = "file-encrypted" as const;
  private readonly vaultPath: string;
  private readonly key: Buffer;

  constructor(dataDir = defaultDataDir()) {
    mkdirSync(dataDir, { recursive: true });
    this.vaultPath = join(dataDir, "secrets.enc");
    this.key = loadOrCreateKey(dataDir);
  }

  private readVault(): VaultFile {
    if (!existsSync(this.vaultPath)) {
      return { version: 1, entries: {} };
    }
    const decrypted = decrypt(readFileSync(this.vaultPath, "utf8"), this.key);
    return JSON.parse(decrypted) as VaultFile;
  }

  private writeVault(vault: VaultFile): void {
    mkdirSync(dirname(this.vaultPath), { recursive: true });
    const payload = encrypt(JSON.stringify(vault), this.key);
    writeFileSync(this.vaultPath, payload, { mode: 0o600 });
  }

  async get(tokenRef: string): Promise<SecretRecord | null> {
    const vault = this.readVault();
    const entry = vault.entries[tokenRef];
    if (!entry) {
      return null;
    }
    return JSON.parse(entry) as SecretRecord;
  }

  async set(tokenRef: string, value: SecretRecord): Promise<void> {
    const vault = this.readVault();
    vault.entries[tokenRef] = JSON.stringify(value);
    this.writeVault(vault);
  }

  async delete(tokenRef: string): Promise<void> {
    const vault = this.readVault();
    delete vault.entries[tokenRef];
    this.writeVault(vault);
  }
}

/**
 * Placeholder for OS keychain / Tauri Stronghold.
 * Throws until desktop implements the real backend.
 */
export class OsKeychainSecretsBackend implements SecretsBackend {
  readonly kind = "os-keychain" as const;

  async get(_tokenRef: string): Promise<SecretRecord | null> {
    throw new Error(
      "OS keychain backend is not wired yet. Use EncryptedFileSecretsBackend in web/API mode, or implement Tauri Stronghold / keyring in apps/desktop.",
    );
  }

  async set(_tokenRef: string, _value: SecretRecord): Promise<void> {
    throw new Error(
      "OS keychain backend is not wired yet. Use EncryptedFileSecretsBackend in web/API mode, or implement Tauri Stronghold / keyring in apps/desktop.",
    );
  }

  async delete(_tokenRef: string): Promise<void> {
    throw new Error(
      "OS keychain backend is not wired yet. Use EncryptedFileSecretsBackend in web/API mode, or implement Tauri Stronghold / keyring in apps/desktop.",
    );
  }
}

export function createDefaultSecretsBackend(): SecretsBackend {
  const preferKeychain = process.env.HOOTSUITE_ISH_SECRETS_BACKEND === "os-keychain";
  if (preferKeychain) {
    return new OsKeychainSecretsBackend();
  }
  return new EncryptedFileSecretsBackend();
}
