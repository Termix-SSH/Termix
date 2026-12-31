/** Reads and writes the OpenSSH known_hosts format. Keys are blob hex. */
import { createHmac } from "crypto";
import ssh2 from "ssh2";
import type { KnownHostsSkipReason as SkipReason } from "../../types/known-hosts.js";

export const MAX_KNOWN_HOSTS_BYTES = 1024 * 1024;
const MAX_LINE_LENGTH = 16 * 1024;
const MAX_ENTRIES = 5000;
const MAX_NAMES = 100;
/** HMAC comparisons one import may spend on hashed lines. */
const MAX_HASH_CHECKS = 5_000_000;
const HASH_CHECKS_PER_TURN = 5000;

const KEY_TYPES = new Set([
  "ssh-ed25519",
  "ecdsa-sha2-nistp256",
  "ecdsa-sha2-nistp384",
  "ecdsa-sha2-nistp521",
  "ssh-rsa",
  "ssh-dss",
]);

interface KnownHostName {
  host: string;
  port: number;
}

export interface KnownHostEntry {
  line: number;
  names: KnownHostName[];
  hashed?: { salt: Buffer; hash: Buffer };
  keyType: string;
  keyHex: string;
}

export interface ParsedKnownHosts {
  entries: KnownHostEntry[];
  skipped: Array<{ line: number; reason: SkipReason }>;
  /** Keys a @revoked line names, so an import never trusts them. */
  revoked: Set<string>;
}

/** The type written inside a key blob, or null when it is not one. */
export function keyBlobType(blob: Buffer): string | null {
  if (blob.length < 4) return null;
  const length = blob.readUInt32BE(0);
  if (length === 0 || length > 64 || length > blob.length - 4) return null;
  return blob.toString("latin1", 4, 4 + length);
}

export function isValidPublicKey(type: string, blob: Buffer): boolean {
  if (!KEY_TYPES.has(type) || keyBlobType(blob) !== type) return false;
  try {
    const parsed = ssh2.utils.parseKey(`${type} ${blob.toString("base64")}`);
    return !(parsed instanceof Error);
  } catch {
    return false;
  }
}

function parsePort(value: string): number | null {
  if (!/^\d{1,5}$/.test(value)) return null;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : null;
}

/** "host" is port 22, "[host]:port" is any other. */
function parseName(name: string): KnownHostName | null {
  if (name.startsWith("[")) {
    const end = name.lastIndexOf("]:");
    if (end < 2) return null;
    const port = parsePort(name.slice(end + 2));
    return port ? { host: name.slice(1, end).toLowerCase(), port } : null;
  }
  return name ? { host: name.toLowerCase(), port: 22 } : null;
}

function parseHashed(field: string) {
  const parts = field.split("|");
  if (parts.length !== 4 || parts[1] !== "1") return null;
  const salt = Buffer.from(parts[2], "base64");
  const hash = Buffer.from(parts[3], "base64");
  return salt.length === 20 && hash.length === 20 ? { salt, hash } : null;
}

export function parseKnownHosts(content: string): ParsedKnownHosts {
  const result: ParsedKnownHosts = {
    entries: [],
    skipped: [],
    revoked: new Set(),
  };
  const lines = content.slice(0, MAX_KNOWN_HOSTS_BYTES).split("\n");

  for (let index = 0; index < lines.length; index++) {
    const line = index + 1;
    const skip = (reason: SkipReason) => result.skipped.push({ line, reason });
    if (lines[index].length > MAX_LINE_LENGTH) {
      skip("too_long");
      continue;
    }
    const text = lines[index].replace(/^\uFEFF/, "").trim();
    if (!text || text.startsWith("#")) continue;
    if (result.entries.length >= MAX_ENTRIES) {
      skip("too_many");
      break;
    }

    const fields = text.split(/[ \t]+/);
    const marker = fields[0].startsWith("@") ? fields.shift() : undefined;
    const [hostField, type, base64] = fields;
    if (!hostField || !type || !base64) {
      skip("invalid");
      continue;
    }
    if (marker === "@cert-authority") {
      skip("cert_authority");
      continue;
    }
    if (marker === "@revoked") {
      result.revoked.add(Buffer.from(base64, "base64").toString("hex"));
      skip("revoked");
      continue;
    }
    if (marker) {
      skip("invalid");
      continue;
    }
    if (!KEY_TYPES.has(type)) {
      skip("unsupported_type");
      continue;
    }
    const blob = Buffer.from(base64, "base64");
    if (!isValidPublicKey(type, blob)) {
      skip("bad_key");
      continue;
    }
    const entry: KnownHostEntry = {
      line,
      names: [],
      keyType: type,
      keyHex: blob.toString("hex"),
    };

    if (hostField.startsWith("|")) {
      const hashed = parseHashed(hostField);
      if (!hashed) {
        skip("invalid");
        continue;
      }
      entry.hashed = hashed;
    } else {
      const names = hostField.split(",").slice(0, MAX_NAMES);
      // Wildcard and negated names match no single saved host.
      const plain = names.filter((name) => !/[*?!]/.test(name));
      entry.names = plain
        .map(parseName)
        .filter((name): name is KnownHostName => name !== null);
      if (entry.names.length === 0) {
        skip(plain.length < names.length ? "pattern" : "invalid");
        continue;
      }
    }
    result.entries.push(entry);
  }
  return result;
}

/** How known_hosts spells an address and port. */
export function knownHostsName(address: string, port: number): string {
  const host = address.replace(/^\[(.*)\]$/, "$1").toLowerCase();
  return port === 22 ? host : `[${host}]:${port}`;
}

export interface MatchTarget {
  id: number;
  address: string;
  port: number;
}

export interface KnownHostsMatch {
  /** Entries for each target id, in file order. */
  byTarget: Map<number, KnownHostEntry[]>;
  /** Entries that named no target. */
  unmatched: number;
  /** True when hashed lines were left unchecked to stay in budget. */
  truncated: boolean;
}

/** Pairs parsed lines with saved hosts by address and port. */
export async function matchKnownHosts(
  entries: KnownHostEntry[],
  targets: MatchTarget[],
): Promise<KnownHostsMatch> {
  const idsByName = new Map<string, number[]>();
  for (const target of targets) {
    const name = knownHostsName(target.address, target.port);
    const ids = idsByName.get(name);
    if (ids) ids.push(target.id);
    else idsByName.set(name, [target.id]);
  }

  const byTarget = new Map<number, KnownHostEntry[]>();
  let unmatched = 0;
  let checks = 0;
  let truncated = false;

  for (const entry of entries) {
    const names = new Set<string>();
    if (entry.hashed) {
      for (const name of idsByName.keys()) {
        if (checks >= MAX_HASH_CHECKS) {
          truncated = true;
          break;
        }
        if (++checks % HASH_CHECKS_PER_TURN === 0) {
          await new Promise((resolve) => setImmediate(resolve));
        }
        const digest = createHmac("sha1", entry.hashed.salt)
          .update(name)
          .digest();
        if (digest.equals(entry.hashed.hash)) {
          names.add(name);
          break;
        }
      }
    } else {
      for (const name of entry.names) {
        const spelled = knownHostsName(name.host, name.port);
        if (idsByName.has(spelled)) names.add(spelled);
      }
    }

    if (names.size === 0) unmatched++;
    for (const name of names) {
      for (const id of idsByName.get(name)!) {
        const found = byTarget.get(id);
        if (found) found.push(entry);
        else byTarget.set(id, [entry]);
      }
    }
  }
  return { byTarget, unmatched, truncated };
}

/** One plain line per address, port and key. */
export function writeKnownHosts(
  keys: Array<{ address: string; port: number; keyHex: string }>,
): string {
  const lines = new Set<string>();
  for (const key of keys) {
    const blob = Buffer.from(key.keyHex, "hex");
    const type = keyBlobType(blob);
    if (!type || !isValidPublicKey(type, blob)) continue;
    const name = knownHostsName(key.address, key.port);
    if (/[\s,|#@*?!]/.test(name)) continue;
    lines.add(`${name} ${type} ${blob.toString("base64")}`);
  }
  return lines.size ? `${[...lines].join("\n")}\n` : "";
}
