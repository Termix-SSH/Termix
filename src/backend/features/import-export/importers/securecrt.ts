/**
 * SecureCRT sessions: the XML from Tools, Export Settings, or the session
 * .ini files from its Config/Sessions folder. A list in an .ini file is a
 * Z:"Name"=count line with its items below it, each after a space. Saved
 * passwords are encrypted by SecureCRT and are not read.
 */

import type { Element } from "@xmldom/xmldom";
import {
  portForward,
  type PortForward,
} from "../../../hosts/import/port-forwards.js";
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
} from "./types.js";
import { childElements, parseXml } from "./xml.js";

const PROTOCOLS: Record<string, ConnectionType> = {
  ssh2: "ssh",
  ssh1: "ssh",
  telnet: "telnet",
  "telnet/ssl": "telnet",
  rdp: "rdp",
};

const SKIPPED_KEYS = new Set(["Default", "__FolderData__"]);

export function looksLikeSecureCrtXml(text: string): boolean {
  return /<VanDyke\b/.test(text);
}

export function looksLikeSecureCrtIni(text: string): boolean {
  return /^S:"Hostname"=/m.test(text);
}

type Values = Record<string, string>;

interface Reader {
  files: ImportFile[];
  out: ParseOutput;
  warnings: ImportWarning[];
  /** A session that goes through another one, by that one's path. */
  jumps: Array<{ host: ParsedHost; through: string }>;
  /** Sessions by their folder path and name. */
  byPath: Map<string, number>;
}

/** The key file without the kind written after it, like "::rawkey". */
function keyFileOf(values: Values): string {
  if (values["Use Global Public Key"] === "1") return "";
  const written = (
    values["Identity Filename V2"] ||
    values["Identity Filename"] ||
    ""
  ).trim();
  // "capi::" names a key in the Windows certificate store, not a file.
  if (/^capi::/i.test(written)) return "";
  return written.replace(/::[a-z0-9]+$/i, "").trim();
}

/** Rows are "name|[address:]port|flag|host|port||", "socks" as the host. */
function readForwards(host: ParsedHost, values: Values, left: string[]): void {
  for (const row of (values["Port Forward Table V2"] ?? "").split("\n")) {
    if (!row.trim()) continue;
    const [name, listen = "", , target = "", port = ""] = row.split("|");
    const socks = /^socks/i.test(target);
    const forward: PortForward | null = portForward(
      socks ? "dynamic" : "local",
      listen,
      `${target || "localhost"}:${port}`,
    );
    if (forward) (host.tunnels ??= []).push(forward);
    else left.push(`Port forwarding ${name.trim()}`);
  }
  if ((values["Reverse Forward Table V2"] ?? "").trim()) {
    left.push("Reverse port forwarding");
  }
}

function applySettings(host: ParsedHost, values: Values, reader: Reader): void {
  const left: string[] = [];
  const keyFile = keyFileOf(values);
  if (keyFile) {
    attachKey(host, reader.files, keyFile, reader.warnings);
    if (!host.key) {
      host.notes = [host.notes, `Key: ${keyFile}`].filter(Boolean).join("\n");
    }
  }
  // 2 means as the global settings say.
  if (values["Enable Agent Forwarding"] === "1") {
    host.sshOptions = { agentForwarding: true };
  }
  const firewall = (values["Firewall Name"] ?? "").trim();
  if (/^session:/i.test(firewall)) {
    reader.jumps.push({
      host,
      through: firewall.slice("session:".length),
    });
  } else if (firewall && firewall.toLowerCase() !== "none") {
    left.push(`Firewall ${firewall}`);
  }
  readForwards(host, values, left);
  noteLeft(reader.warnings, host.name, left);
}

const pathKey = (path: string) => folderParts(path).join("/").toLowerCase();

function applyJumps({ out, warnings, jumps, byPath }: Reader): void {
  for (const { host, through } of jumps) {
    const target = byPath.get(pathKey(through));
    if (target === undefined || out.hosts[target] === host) {
      warnings.push({ name: host.name, code: "jump", detail: through });
    } else {
      host.hops = [target];
    }
  }
}

function toHost(
  name: string,
  folder: string[],
  values: Values,
  reader: Reader,
) {
  const { out } = reader;
  const address = (values.Hostname ?? "").trim();
  if (!address) {
    out.skipped.push({ name, code: "noHost" });
    return;
  }
  const protocolName = (values["Protocol Name"] ?? "SSH2").trim();
  const type = PROTOCOLS[protocolName.toLowerCase()];
  if (!type) {
    out.skipped.push({ name, code: "protocol", detail: protocolName });
    return;
  }
  const port =
    type === "ssh"
      ? (values["[SSH2] Port"] ?? values["[SSH1] Port"] ?? values.Port)
      : (values.Port ?? values["[Telnet] Port"]);
  const host: ParsedHost = {
    name,
    ip: address,
    port: portOf(port, type),
    username: (values.Username ?? "").trim(),
    folder,
    tags: [],
    notes: (values.Description ?? "").trim(),
    connectionType: type,
  };
  reader.byPath.set(pathKey([...folder, name].join("/")), out.hosts.length);
  out.hosts.push(host);
  if (type === "ssh") applySettings(host, values, reader);
}

function valuesOf(key: Element): Values {
  const values: Values = {};
  for (const child of childElements(key)) {
    if (child.localName === "key") continue;
    const name = child.getAttribute("name");
    if (!name) continue;
    if (child.localName === "array") {
      values[name] = childElements(child)
        .map((item) => item.textContent ?? "")
        .join("\n");
    } else {
      values[name] = child.textContent ?? "";
    }
  }
  return values;
}

function walk(key: Element, folder: string[], reader: Reader) {
  for (const child of childElements(key, "key")) {
    const name = child.getAttribute("name") ?? "";
    if (!name || SKIPPED_KEYS.has(name)) continue;
    const values = valuesOf(child);
    if ("Hostname" in values || "Protocol Name" in values) {
      toHost(name, folder, values, reader);
    } else {
      walk(child, [...folder, name], reader);
    }
  }
}

function readIni(text: string): Values {
  const values: Values = {};
  let list = "";
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (list && line.startsWith(" ")) {
      const item = line.slice(1);
      values[list] = values[list] ? `${values[list]}\n${item}` : item;
      continue;
    }
    const match = line.match(/^([SDZ]):"([^"]+)"=(.*)$/);
    list = match?.[1] === "Z" ? match[2] : "";
    if (!match || list) continue;
    values[match[2]] =
      match[1] === "D" ? String(Number.parseInt(match[3], 16)) : match[3];
  }
  return values;
}

/** One session per .ini, named after the file; its folder is the path. */
function readSessionFile(file: ImportFile, reader: Reader): void {
  const path = folderParts(file.name);
  const fileName = path.pop() ?? file.name;
  const name = fileName.replace(/\.ini$/i, "");
  if (SKIPPED_KEYS.has(name)) return;
  const sessionsAt = path.findIndex(
    (part) => part.toLowerCase() === "sessions",
  );
  const folder = sessionsAt === -1 ? path : path.slice(sessionsAt + 1);
  toHost(name, folder, readIni(file.content), reader);
}

export function parseSecureCrt(files: ImportFile[]): ParseOutput {
  const out: ParseOutput = { hosts: [], skipped: [] };
  const warnings: ImportWarning[] = [];
  const reader: Reader = {
    files,
    out,
    warnings,
    jumps: [],
    byPath: new Map(),
  };
  for (const file of files) {
    if (looksLikeSecureCrtXml(file.content)) {
      const root = parseXml(file.content);
      const sessions = childElements(root, "key").find(
        (key) => key.getAttribute("name") === "Sessions",
      );
      if (sessions) walk(sessions, [], reader);
    } else if (looksLikeSecureCrtIni(file.content)) {
      readSessionFile(file, reader);
    }
  }
  applyJumps(reader);
  return { ...out, warnings };
}
