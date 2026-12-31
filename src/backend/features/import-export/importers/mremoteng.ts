/**
 * mRemoteNG connections (confCons.xml). Passwords are AES-GCM with a key
 * from PBKDF2-HMAC-SHA1 of the master password, laid out as
 * salt(16) | nonce(16) | ciphertext | tag(16) with the salt as associated
 * data. Files from before 1.75 use AES-CBC with an MD5 key. Without a
 * master password set, mRemoteNG uses "mR3m".
 */

import crypto from "node:crypto";
import type { Element } from "@xmldom/xmldom";
import { soundSettings, type RdpSound } from "../../../../types/rdp-sound.js";
import {
  ImportFormatError,
  noteLeft,
  portOf,
  type ConnectionType,
  type ImportFile,
  type ImportWarning,
  type ParsedHost,
  type ParseOutput,
} from "./types.js";
import { gatewaySettings } from "./rdp.js";
import { childElements, parseXml } from "./xml.js";

const DEFAULT_MASTER_PASSWORD = "mR3m";

const PROTOCOLS: Record<string, ConnectionType> = {
  ssh1: "ssh",
  ssh2: "ssh",
  telnet: "telnet",
  rdp: "rdp",
  vnc: "vnc",
};

const SOUND: Record<string, RdpSound> = {
  bringtothiscomputer: "here",
  leaveatremotecomputer: "server",
  donotplay: "off",
};

interface Cipher {
  gcm: boolean;
  iterations: number;
}

export function looksLikeMremoteng(text: string): boolean {
  return /<(?:\w+:)?Connections\b[^>]*\bConfVersion=/.test(text);
}

/** Decrypts one value, or returns null when the password does not fit. */
function decryptValue(
  value: string,
  password: string,
  cipher: Cipher,
): string | null {
  try {
    const data = Buffer.from(value, "base64");
    if (cipher.gcm) {
      if (data.length < 48) return null;
      const salt = data.subarray(0, 16);
      const nonce = data.subarray(16, 32);
      const tag = data.subarray(data.length - 16);
      const body = data.subarray(32, data.length - 16);
      const key = crypto.pbkdf2Sync(
        // BouncyCastle keeps the low byte of each character.
        Buffer.from(password, "latin1"),
        salt,
        cipher.iterations,
        32,
        "sha1",
      );
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, nonce);
      decipher.setAAD(salt);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString(
        "utf8",
      );
    }
    if (data.length < 32) return null;
    const key = crypto.createHash("md5").update(password, "utf8").digest();
    const decipher = crypto.createDecipheriv(
      "aes-128-cbc",
      key,
      data.subarray(0, 16),
    );
    return Buffer.concat([
      decipher.update(data.subarray(16)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

function cipherOf(root: Element): Cipher {
  const engine = root.getAttribute("EncryptionEngine");
  const mode = root.getAttribute("BlockCipherMode");
  const iterations = Number.parseInt(
    root.getAttribute("KdfIterations") ?? "",
    10,
  );
  return {
    gcm: !!engine && (mode ?? "GCM").toUpperCase() === "GCM",
    iterations:
      Number.isInteger(iterations) && iterations > 0 ? iterations : 1000,
  };
}

/** The master password that opens this file. */
function masterPassword(
  root: Element,
  given: string | undefined,
  cipher: Cipher,
): string {
  const marker = root.getAttribute("Protected");
  const candidates = [DEFAULT_MASTER_PASSWORD, ...(given ? [given] : [])];
  if (!marker) return given || DEFAULT_MASTER_PASSWORD;
  for (const candidate of candidates) {
    const opened = decryptValue(marker, candidate, cipher);
    if (opened === "ThisIsNotProtected" || opened === "ThisIsProtected") {
      return candidate;
    }
  }
  throw given
    ? new ImportFormatError("wrongPassword", "The master password is wrong")
    : new ImportFormatError(
        "needsPassword",
        "This file is protected with a master password",
      );
}

/** The RD Gateway of an RDP connection. "Yes" uses the host's own login. */
function gatewayOf(
  node: Element,
  decrypt: (value: string) => string | null,
): { settings: Record<string, string>; unreadable: boolean } {
  const read = (key: string) =>
    (node.getAttribute(`RDGateway${key}`) ?? "").trim();
  if (!["always", "detect"].includes(read("UsageMethod").toLowerCase())) {
    return { settings: {}, unreadable: false };
  }
  const own = read("UseConnectionCredentials").toLowerCase() === "no";
  const sealed = own ? read("Password") : "";
  const password = sealed ? decrypt(sealed) : "";
  return {
    settings: gatewaySettings({
      host: read("Hostname"),
      ...(own
        ? {
            username: read("Username"),
            password: password ?? "",
            domain: read("Domain"),
          }
        : {}),
    }),
    unreadable: password === null,
  };
}

/** Sound, microphone and the start program of an RDP connection. */
function rdpSettings(node: Element): Record<string, string | boolean> {
  const sound = SOUND[(node.getAttribute("RedirectSound") ?? "").toLowerCase()];
  const program = (node.getAttribute("StartProgram") ?? "").trim();
  return Object.fromEntries(
    Object.entries({
      ...(sound ? soundSettings(sound) : {}),
      ...(node.getAttribute("RedirectAudioCapture")?.toLowerCase() === "true"
        ? { microphone: true }
        : {}),
      ...(program ? { "initial-program": program } : {}),
    }).filter(([, value]) => value !== undefined),
  ) as Record<string, string | boolean>;
}

/** Programs it runs around a connection. */
function leftOut(node: Element): string[] {
  const named = {
    OpeningCommand: "Opening command",
    PreExtApp: "External tool",
  };
  return Object.entries(named)
    .filter(([attribute]) => (node.getAttribute(attribute) ?? "").trim())
    .map(([, label]) => label);
}

/** The description, and the domain a login other than RDP can't keep. */
function notesOf(node: Element, domain: string): string {
  return [
    (node.getAttribute("Descr") ?? "").trim(),
    domain ? `Domain: ${domain}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

interface Reader {
  decrypt: (value: string) => string | null;
  out: ParseOutput;
  warnings: ImportWarning[];
  /** A connection tunnelled through another one, by that one's name. */
  tunnels: Array<{ host: ParsedHost; through: string }>;
}

function readConnection(node: Element, folder: string[], reader: Reader): void {
  const { out, decrypt } = reader;
  const name = node.getAttribute("Name") ?? "?";
  const protocol = node.getAttribute("Protocol") ?? "";
  const type = PROTOCOLS[protocol.toLowerCase()];
  if (!type) {
    out.skipped.push({ name, code: "protocol", detail: protocol });
    return;
  }
  const address = (node.getAttribute("Hostname") ?? "").trim();
  if (!address) {
    out.skipped.push({ name, code: "noHost" });
    return;
  }
  const sealed = node.getAttribute("Password") ?? "";
  const password = sealed ? decrypt(sealed) : "";
  const gateway = type === "rdp" ? gatewayOf(node, decrypt) : null;
  if (password === null || gateway?.unreadable) {
    out.skipped.push({ name, code: "password" });
  }
  const domain = (node.getAttribute("Domain") ?? "").trim();
  const host: ParsedHost = {
    name,
    ip: address,
    port: portOf(node.getAttribute("Port"), type),
    username: (node.getAttribute("Username") ?? "").trim(),
    folder,
    tags: [],
    notes: notesOf(node, type === "rdp" ? "" : domain),
    connectionType: type,
    ...(password ? { password } : {}),
    ...(domain && type === "rdp" ? { domain } : {}),
  };
  const settings = {
    ...(gateway?.settings["gateway-hostname"] ? gateway.settings : {}),
    ...(gateway ? rdpSettings(node) : {}),
  };
  if (Object.keys(settings).length) host.guacamoleConfig = settings;
  const through = (node.getAttribute("SSHTunnelConnectionName") ?? "").trim();
  if (through) reader.tunnels.push({ host, through });
  noteLeft(reader.warnings, name, leftOut(node));
  out.hosts.push(host);
}

function walk(parent: Element, folder: string[], reader: Reader) {
  for (const node of childElements(parent, "Node")) {
    if (node.getAttribute("Type") === "Container") {
      walk(node, [...folder, node.getAttribute("Name") ?? "?"], reader);
    } else {
      readConnection(node, folder, reader);
    }
  }
}

/** The SSH tunnel of a connection is another connection, used as its jump. */
function applyTunnels(
  out: ParseOutput,
  warnings: ImportWarning[],
  tunnels: Reader["tunnels"],
): void {
  for (const { host, through } of tunnels) {
    const target = out.hosts.findIndex(
      (other) =>
        other !== host &&
        other.connectionType === "ssh" &&
        other.name === through,
    );
    if (target < 0) {
      warnings.push({ name: host.name, code: "jump", detail: through });
    } else {
      host.hops = [target];
    }
  }
}

export function parseMremoteng(
  files: ImportFile[],
  given?: string,
): ParseOutput {
  const out: ParseOutput = { hosts: [], skipped: [] };
  const warnings: ImportWarning[] = [];
  const tunnels: Reader["tunnels"] = [];
  for (const file of files) {
    let root = parseXml(file.content);
    const cipher = cipherOf(root);
    const password = masterPassword(root, given, cipher);
    const decrypt = (value: string) => decryptValue(value, password, cipher);
    if (root.getAttribute("FullFileEncryption")?.toLowerCase() === "true") {
      const opened = decrypt((root.textContent ?? "").trim());
      if (opened === null) {
        throw new ImportFormatError(
          "unreadable",
          "The file could not be decrypted",
        );
      }
      root = parseXml(`<Connections>${opened}</Connections>`);
    }
    walk(root, [], { decrypt, out, warnings, tunnels });
  }
  applyTunnels(out, warnings, tunnels);
  return { ...out, warnings };
}
