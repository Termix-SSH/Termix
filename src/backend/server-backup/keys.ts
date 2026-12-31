/**
 * The settings file (DATA_DIR/.env) and the keys that saved passwords are
 * sealed with. Keys can also come from the environment or a secret file, and
 * then an admin may not want them in a backup.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SystemCrypto } from "../crypto/system-crypto.js";

/** Needed to read what is in the database. */
const DATA_KEYS = [
  "ENCRYPTION_KEY",
  "OIDC_SYSTEM_SECRET",
  "WEBAUTHN_SYSTEM_SECRET",
];

/**
 * Belong to one server or say where its database is, so a restored server
 * keeps its own. A new JWT secret also ends every old login.
 */
const STAYS =
  /^(JWT_SECRET|DATABASE_KEY|INTERNAL_AUTH_TOKEN|DB_FILE_KEY)(_PREVIOUS)?(_FILE)?$|^(DATABASE_URL|DATABASE_DIALECT|DATABASE_SSL|DATABASE_POOL_MAX|DB_FILE_ENCRYPTION|DATA_DIR|ALLOW_EMPTY_DATA_DIR|TERMIX_REQUIRE_EXTERNAL_SECRETS|NODE_OPTIONS|NODE_ENV|VERSION|PATH)$/;

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function envFile(dataDir: string): string {
  try {
    return fs.readFileSync(path.join(dataDir, ".env"), "utf8");
  } catch {
    return "";
  }
}

function lines(content: string): Array<{ name: string; line: string }> {
  const found: Array<{ name: string; line: string }> = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, "");
    const at = line.indexOf("=");
    if (at < 1 || line.startsWith("#")) continue;
    const name = line.slice(0, at).trim();
    if (NAME.test(name)) {
      found.push({ name, line: `${name}=${line.slice(at + 1)}` });
    }
  }
  return found;
}

/** Tells two keys apart without giving either away. */
export const keyId = (key: Buffer) =>
  crypto
    .createHmac("sha256", key)
    .update("termix-server-backup-key-id")
    .digest("hex")
    .slice(0, 32);

/** Keys that do not come from the settings file. */
export async function keysOutside(): Promise<string[]> {
  const system = SystemCrypto.getInstance();
  const names: string[] = [];
  for (const name of DATA_KEYS) {
    if (await system.isExternalSecret(name)) names.push(name);
  }
  return names;
}

/** The settings and keys as the text a backup holds. */
export async function readSettingsFile(
  dataDir: string,
  includeOutsideKeys: boolean,
): Promise<string> {
  const own = lines(envFile(dataDir)).filter(({ name }) => !STAYS.test(name));
  const system = SystemCrypto.getInstance();
  const outside = await keysOutside();
  const kept = own.filter(({ name }) => !outside.includes(name));
  if (includeOutsideKeys && outside.length > 0) {
    if (outside.includes("ENCRYPTION_KEY")) {
      const key = await system.getEncryptionKey();
      const previous = await system.getPreviousKeys("ENCRYPTION_KEY");
      kept.push({ name: "", line: `ENCRYPTION_KEY=${key.toString("hex")}` });
      if (previous.length > 0) {
        kept.push({
          name: "",
          line: `ENCRYPTION_KEY_PREVIOUS=${previous.map((k) => k.toString("hex")).join(",")}`,
        });
      }
    }
    for (const name of outside) {
      const value = process.env[name];
      if (name !== "ENCRYPTION_KEY" && value && !/[\r\n]/.test(value)) {
        kept.push({ name, line: `${name}=${value}` });
      }
    }
  }
  return kept.map(({ line }) => line + "\n").join("");
}

/** The settings file of the restored server: the backup's, with what this server keeps. */
export function mergeSettingsFile(
  fromBackup: string,
  dataDir: string,
  encryptionKey: string | null,
): string {
  const merged = new Map<string, string>();
  for (const { name, line } of lines(fromBackup)) {
    if (!STAYS.test(name)) merged.set(name, line);
  }
  for (const { name, line } of lines(envFile(dataDir))) {
    if (STAYS.test(name)) merged.set(name, line);
  }
  // Null when this server gets the same key from outside the settings file.
  if (encryptionKey === null) merged.delete("ENCRYPTION_KEY");
  else merged.set("ENCRYPTION_KEY", `ENCRYPTION_KEY=${encryptionKey}`);
  return `# Termix settings and keys, from a server backup\n${[...merged.values()].join("\n")}\n`;
}

export function encryptionKeyIn(settings: string): string | null {
  const line = lines(settings).find(({ name }) => name === "ENCRYPTION_KEY");
  const value = line?.line.slice("ENCRYPTION_KEY=".length).trim() ?? "";
  return /^[0-9a-f]{64}$/i.test(value) ? value : null;
}
