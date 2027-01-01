/**
 * Remmina .remmina profiles, one host per file. Checked against Remmina
 * master (bb33690, February 2026). Saved passwords are 3DES encrypted with
 * the secret in remmina.pref, so they come over only when that file is picked
 * too.
 */

import { createDecipheriv } from "node:crypto";
import { soundSettings, type RdpSound } from "../../../../types/rdp-sound.js";
import { gatewaySettings } from "./rdp.js";
import {
  attachKey,
  folderParts,
  noteLeft,
  portOf,
  type ConnectionType,
  type ImportFile,
  type ImportWarning,
  type ParsedHost,
  type ParseOutput,
  type SkippedEntry,
} from "./types.js";

const PROTOCOLS: Record<string, ConnectionType> = {
  SSH: "ssh",
  SFTP: "ssh",
  RDP: "rdp",
  VNC: "vnc",
  VNCI: "vnc",
  TELNET: "telnet",
};

export function looksLikeRemmina(text: string): boolean {
  return /^\[remmina(?:_pref)?\]/m.test(text);
}

function readIni(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split("\n")) {
    const match = /^\s*([^=#[\s][^=]*)=(.*)$/.exec(line);
    if (match) values.set(match[1].trim(), match[2].trim());
  }
  return values;
}

/** Remmina's secret: a 24 byte 3DES key followed by the 8 byte IV. */
function readSecret(files: ImportFile[]): Buffer | null {
  for (const file of files) {
    if (!/^\[remmina_pref\]/m.test(file.content)) continue;
    const secret = Buffer.from(
      readIni(file.content).get("secret") ?? "",
      "base64",
    );
    if (secret.length >= 32) return secret;
  }
  return null;
}

function decrypt(value: string, secret: Buffer): string | null {
  const data = Buffer.from(value, "base64");
  if (!data.length || data.length % 8) return null;
  try {
    const decipher = createDecipheriv(
      "des-ede3-cbc",
      secret.subarray(0, 24),
      secret.subarray(24, 32),
    );
    decipher.setAutoPadding(false);
    const plain = Buffer.concat([decipher.update(data), decipher.final()]);
    const end = plain.indexOf(0);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      end < 0 ? plain : plain.subarray(0, end),
    );
    return text || null;
  } catch {
    return null;
  }
}

/** "host", "host:port", "[v6]:port" or a VNC ":display". */
function readServer(
  server: string,
  type: ConnectionType,
): { ip: string; port: number } {
  const text = server.replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "");
  const match = /^\[([^\]]+)\](?::(\d+))?$/.exec(text);
  let ip = match ? match[1] : text;
  let port = match?.[2] ?? "";
  if (!match && text.indexOf(":") === text.lastIndexOf(":")) {
    [ip, port = ""] = text.split(":");
  }
  if (type === "vnc" && port && Number(port) < 100) {
    return { ip, port: 5900 + Number(port) };
  }
  return { ip, port: portOf(port, type) };
}

type Get = (key: string) => string;

interface Reader {
  files: ImportFile[];
  hosts: ParsedHost[];
  warnings: ImportWarning[];
  /** A saved password, or a warning that it can't be read. */
  password: (name: string, value: string) => string | undefined;
  /** Tunnel servers already added, by login. */
  tunnels: Map<string, number>;
}

/** Notes are saved URI escaped. */
function notesOf(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** "off", "remote" or "local" with a quality after it. */
function soundOf(value: string): RdpSound | null {
  if (value === "off") return "off";
  if (value === "remote") return "server";
  return value.startsWith("local") ? "here" : null;
}

function applyRdp(reader: Reader, host: ParsedHost, get: Get): void {
  const microphone = !["", "0", "off"].includes(get("microphone"));
  const config = {
    ...(get("gateway_server")
      ? gatewaySettings({
          host: get("gateway_server"),
          username: get("gateway_username"),
          password: reader.password(host.name, get("gateway_password")),
          domain: get("gateway_domain"),
        })
      : {}),
    ...Object.fromEntries(
      Object.entries(soundSettings(soundOf(get("sound")))).filter(
        ([, value]) => value !== undefined,
      ),
    ),
    ...(microphone ? { microphone: true } : {}),
    ...(get("exec") ? { "initial-program": get("exec") } : {}),
  } as Record<string, string | boolean>;
  if (Object.keys(config).length) host.guacamoleConfig = config;
}

function applySsh(reader: Reader, host: ParsedHost, get: Get): void {
  // ssh_auth: 0 password, 1 and 2 keys, 3 agent.
  if (get("ssh_auth") === "3") host.agent = true;
  if (get("ssh_auth") === "1") {
    attachKey(host, reader.files, get("ssh_privatekey"), reader.warnings);
    const phrase = reader.password(host.name, get("ssh_passphrase"));
    if (phrase) host.keyPassword = phrase;
  }
  if (get("ssh_proxycommand")) {
    reader.warnings.push({
      name: host.name,
      code: "proxyCommand",
      detail: get("ssh_proxycommand"),
    });
  }
}

function leftBehind(type: ConnectionType, get: Get): string[] {
  return [
    get("precommand") || get("postcommand") ? "Commands before and after" : "",
    type === "ssh" && get("exec") ? "Start-up program" : "",
    type === "ssh" && get("ssh_forward_x11") === "1" ? "X11 forwarding" : "",
    type === "rdp" && get("sharefolder") ? "Shared folder" : "",
  ].filter(Boolean);
}

/** The SSH server a connection is tunneled through, as a jump host. */
function applyTunnel(reader: Reader, host: ParsedHost, get: Get): void {
  // With no tunnel server, Remmina runs SSH on the host itself.
  const own = !get("ssh_tunnel_server");
  const jump = own
    ? { ip: host.ip, port: 22 }
    : readServer(get("ssh_tunnel_server"), "ssh");
  if (own && get("ssh_tunnel_loopback") === "1") host.ip = "127.0.0.1";
  const username = get("ssh_tunnel_username");
  const key = `${username}@${jump.ip}:${jump.port}`;
  let index = reader.tunnels.get(key);
  if (index === undefined) {
    const via: ParsedHost = {
      name: own ? `${host.name} (SSH)` : jump.ip,
      ip: jump.ip,
      port: jump.port,
      username,
      folder: host.folder,
      tags: [],
      notes: "",
      connectionType: "ssh",
      implied: true,
    };
    const password = reader.password(via.name, get("ssh_tunnel_password"));
    if (password) via.password = password;
    attachKey(via, reader.files, get("ssh_tunnel_privatekey"), reader.warnings);
    index = reader.hosts.push(via) - 1;
    reader.tunnels.set(key, index);
  }
  host.hops = [index];
}

function readProfile(
  reader: Reader,
  file: ImportFile,
  skipped: SkippedEntry[],
): void {
  const values = readIni(file.content);
  const get = (key: string) => values.get(key) ?? "";
  const name = get("name") || folderParts(file.name).pop() || file.name;
  const type = PROTOCOLS[get("protocol").toUpperCase()];
  if (!type) {
    skipped.push({ name, code: "protocol", detail: get("protocol") });
    return;
  }
  const target = readServer(get("server"), type);
  if (!target.ip) {
    skipped.push({ name, code: "noHost" });
    return;
  }
  const host: ParsedHost = {
    name,
    ip: target.ip,
    port: target.port,
    username: get("username"),
    folder: folderParts(get("group"), /\//),
    tags: folderParts(get("labels"), /,/),
    notes: notesOf(get("notes_text")),
    connectionType: type,
  };
  if (get("domain")) host.domain = get("domain");
  const saved = reader.password(name, get("password"));
  if (saved) host.password = saved;
  if (type === "rdp") applyRdp(reader, host, get);
  if (type === "ssh") applySsh(reader, host, get);
  noteLeft(reader.warnings, name, leftBehind(type, get));
  if (get("ssh_tunnel_enabled") === "1") applyTunnel(reader, host, get);
  reader.hosts.push(host);
}

export function parseRemmina(files: ImportFile[]): ParseOutput {
  const skipped: SkippedEntry[] = [];
  const secret = readSecret(files);
  const reader: Reader = {
    files,
    hosts: [],
    warnings: [],
    tunnels: new Map(),
    password: (name, value) => {
      if (!value) return undefined;
      // "." means the password is in the desktop keyring, not in the file.
      const plain = value !== "." && secret ? decrypt(value, secret) : null;
      if (!plain) reader.warnings.push({ name, code: "password" });
      return plain ?? undefined;
    },
  };

  for (const file of files) {
    if (/^\[remmina\]/m.test(file.content)) readProfile(reader, file, skipped);
  }

  return { hosts: reader.hosts, skipped, warnings: reader.warnings };
}
