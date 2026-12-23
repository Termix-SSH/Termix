/**
 * Remmina .remmina profiles, one host per file. Checked against Remmina
 * master (bb33690, February 2026). Saved passwords are 3DES encrypted with
 * the secret in remmina.pref, so they come over only when that file is picked
 * too.
 */

import { createDecipheriv } from "node:crypto";
import { gatewaySettings } from "./rdp.js";
import {
  attachKey,
  folderParts,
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
    const match = /^\s*([^=#[\s][^=]*?)\s*=(.*)$/.exec(line);
    if (match) values.set(match[1], match[2].trim());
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

export function parseRemmina(files: ImportFile[]): ParseOutput {
  const hosts: ParsedHost[] = [];
  const skipped: SkippedEntry[] = [];
  const warnings: ImportWarning[] = [];
  const tunnels = new Map<string, number>();
  const secret = readSecret(files);

  const password = (name: string, value: string | undefined) => {
    if (!value) return undefined;
    // "." means the password is in the desktop keyring, not in the file.
    const plain = value !== "." && secret ? decrypt(value, secret) : null;
    if (!plain) warnings.push({ name, code: "password" });
    return plain ?? undefined;
  };

  for (const file of files) {
    if (!/^\[remmina\]/m.test(file.content)) continue;
    const values = readIni(file.content);
    const get = (key: string) => values.get(key) ?? "";
    const name = get("name") || folderParts(file.name).pop() || file.name;
    const type = PROTOCOLS[get("protocol").toUpperCase()];
    if (!type) {
      skipped.push({ name, code: "protocol", detail: get("protocol") });
      continue;
    }
    const target = readServer(get("server"), type);
    const tunnel = get("ssh_tunnel_enabled") === "1";
    const host: ParsedHost = {
      name,
      ip: target.ip,
      port: target.port,
      username: get("username"),
      folder: folderParts(get("group"), /\//),
      tags: [],
      notes: "",
      connectionType: type,
    };
    if (!host.ip) {
      skipped.push({ name, code: "noHost" });
      continue;
    }
    if (get("domain")) host.domain = get("domain");
    const saved = password(name, get("password"));
    if (saved) host.password = saved;
    if (type === "rdp" && get("gateway_server")) {
      host.guacamoleConfig = gatewaySettings({
        host: get("gateway_server"),
        username: get("gateway_username"),
        password: password(name, get("gateway_password")),
        domain: get("gateway_domain"),
      });
    }
    if (type === "ssh") {
      // ssh_auth: 0 password, 1 and 2 keys, 3 agent.
      if (get("ssh_auth") === "3") host.agent = true;
      if (get("ssh_auth") === "1") {
        attachKey(host, files, get("ssh_privatekey"), warnings);
        const phrase = password(name, get("ssh_passphrase"));
        if (phrase) host.keyPassword = phrase;
      }
      if (get("ssh_proxycommand")) {
        warnings.push({
          name,
          code: "proxyCommand",
          detail: get("ssh_proxycommand"),
        });
      }
    }

    if (tunnel) {
      // With no tunnel server, Remmina runs SSH on the host itself.
      const own = !get("ssh_tunnel_server");
      const jump = own
        ? { ip: host.ip, port: 22 }
        : readServer(get("ssh_tunnel_server"), "ssh");
      if (own && get("ssh_tunnel_loopback") === "1") host.ip = "127.0.0.1";
      const username = get("ssh_tunnel_username");
      const key = `${username}@${jump.ip}:${jump.port}`;
      let index = tunnels.get(key);
      if (index === undefined) {
        const via: ParsedHost = {
          name: own ? `${name} (SSH)` : jump.ip,
          ip: jump.ip,
          port: jump.port,
          username,
          folder: host.folder,
          tags: [],
          notes: "",
          connectionType: "ssh",
          implied: true,
        };
        const tunnelPassword = password(via.name, get("ssh_tunnel_password"));
        if (tunnelPassword) via.password = tunnelPassword;
        attachKey(via, files, get("ssh_tunnel_privatekey"), warnings);
        index = hosts.push(via) - 1;
        tunnels.set(key, index);
      }
      host.hops = [index];
    }
    hosts.push(host);
  }

  return { hosts, skipped, warnings };
}
