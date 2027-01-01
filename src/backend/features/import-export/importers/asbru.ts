/**
 * Asbru Connection Manager YAML, both a whole asbru.yml and an exported
 * selection (checked against Asbru 6.4.1). Its passwords are encrypted with
 * Asbru's own cipher and are not read. "use proxy" is 0 for the global
 * settings, 1 for SOCKS and 3 for a jump server.
 */

import {
  parseJumpList,
  proxyCommandHops,
  words,
  type SshConfigHop,
} from "../../../hosts/import/ssh-config.js";
import {
  sshForward,
  type PortForward,
} from "../../../hosts/import/port-forwards.js";
import { readYaml } from "./yaml.js";
import {
  attachKey,
  noteLeft,
  portOf,
  type ConnectionType,
  type ImportFile,
  type ImportWarning,
  type ParsedHost,
  type ParseOutput,
  type SkippedEntry,
} from "./types.js";

type Node = Record<string, unknown>;

export function looksLikeAsbru(text: string): boolean {
  return /__PAC__ROOT__|__PAC__EXPORTED__|^environments:/m.test(text);
}

const node = (value: unknown): Node =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Node)
    : {};

const str = (value: unknown): string =>
  typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";

function protocolOf(method: string): ConnectionType | null {
  if (/^(ssh|sftp|mosh)\b/i.test(method)) return "ssh";
  if (/^telnet\b/i.test(method)) return "telnet";
  if (/^rdp\b/i.test(method)) return "rdp";
  if (/^vnc\b/i.test(method)) return "vnc";
  return null;
}

const FORWARD_FLAGS: Record<string, PortForward["mode"]> = {
  "-L": "local",
  "-R": "remote",
  "-D": "dynamic",
};

interface SshArguments {
  agentForwarding: boolean;
  interval: number;
  hops: SshConfigHop[];
  forwards: PortForward[];
  /** Forwards a tunnel can't hold. */
  left: string[];
  unread?: string;
}

function readJump(
  out: SshArguments,
  written: string,
  list: SshConfigHop[] | null,
): void {
  if (list) out.hops = list;
  else out.unread = written;
}

/** One "-o Key=value" argument. */
function readOption(out: SshArguments, option: string): void {
  const match = /^([^=\s]+)(?:=|\s+)(.*)$/s.exec(option);
  if (!match) return;
  const [, key, value] = match;
  if (/^proxycommand$/i.test(key)) {
    readJump(out, option, proxyCommandHops(value));
  }
  if (/^proxyjump$/i.test(key)) readJump(out, option, parseJumpList(value));
  if (/^serveraliveinterval$/i.test(key)) out.interval = Number(value) || 0;
  if (/^forwardagent$/i.test(key)) {
    out.agentForwarding = value.toLowerCase() === "yes";
  }
}

/** What the ssh arguments of a connection say about jumps and forwarding. */
function readArguments(options: string): SshArguments {
  const args = words(options);
  const out: SshArguments = {
    agentForwarding: false,
    interval: 0,
    hops: [],
    forwards: [],
    left: [],
  };
  for (let i = 0; i < args.length; i++) {
    // "-L8080:host:80" is as good as "-L 8080:host:80".
    const [, flag, attached] = /^(-[AJLRDo])(.*)$/.exec(args[i]) ?? [];
    if (!flag) continue;
    if (flag === "-A") {
      out.agentForwarding = true;
      continue;
    }
    const value = attached || (args[++i] ?? "");
    if (flag === "-o") readOption(out, value);
    else if (flag === "-J") readJump(out, `-J ${value}`, parseJumpList(value));
    else {
      const forward = sshForward(FORWARD_FLAGS[flag], value);
      if (forward) out.forwards.push(forward);
      else out.left.push(`${flag} ${value}`);
    }
  }
  return out;
}

interface Reader {
  files: ImportFile[];
  hosts: ParsedHost[];
  skipped: SkippedEntry[];
  warnings: ImportWarning[];
  jumps: Map<string, number>;
}

/** One exported file, with the global settings it came with. */
interface Document {
  entries: Node;
  defaults: Node;
  /** An exported selection is renamed "name - copy" by Asbru itself. */
  exported: boolean;
}

const nameOf = (document: Document, entry: Node) =>
  document.exported ? str(entry.name).replace(/ - copy$/, "") : str(entry.name);

function folderOf(document: Document, entry: Node): string[] {
  const path: string[] = [];
  const seen = new Set<string>();
  let id = str(entry.parent);
  while (id && !id.startsWith("__PAC__") && !seen.has(id)) {
    seen.add(id);
    const parent = node(document.entries[id]);
    if (nameOf(document, parent)) path.unshift(nameOf(document, parent));
    id = str(parent.parent);
  }
  return path;
}

function jumpHost(
  reader: Reader,
  hop: SshConfigHop,
  folder: string[],
  key: string,
): number {
  const id = `${hop.user ?? ""}@${hop.host}:${hop.port ?? 22}`;
  let index = reader.jumps.get(id);
  if (index === undefined) {
    const host: ParsedHost = {
      name: hop.host,
      ip: hop.host,
      port: hop.port ?? 22,
      username: hop.user ?? "",
      folder,
      tags: [],
      notes: "",
      connectionType: "ssh",
      implied: true,
    };
    const path = key || (hop.identityFile ?? "");
    attachKey(host, reader.files, path, reader.warnings);
    index = reader.hosts.push(host) - 1;
    reader.jumps.set(id, index);
  }
  return index;
}

/** The SOCKS proxy or jump server of a connection, its own or the global one. */
function routeOf(
  document: Document,
  entry: Node,
): { source: Node; kind: "proxy" | "jump" | null } {
  const own = Number(entry["use proxy"]);
  if (own !== 0) {
    const kind = own === 1 ? "proxy" : own === 3 ? "jump" : null;
    return { source: entry, kind };
  }
  const global = str(document.defaults.proxy);
  return {
    source: document.defaults,
    kind: global === "Proxy" ? "proxy" : global === "Jump" ? "jump" : null,
  };
}

/** Sets the route. True when a jump server takes the place of ssh's own. */
function applyRoute(
  reader: Reader,
  document: Document,
  entry: Node,
  host: ParsedHost,
): boolean {
  const { source, kind } = routeOf(document, entry);
  if (kind === "proxy" && str(source["proxy ip"])) {
    const username = str(source["proxy user"]);
    host.proxy = {
      type: "socks5",
      host: str(source["proxy ip"]),
      port: Number(source["proxy port"]) || 1080,
      ...(username ? { username } : {}),
    };
    if (str(source["proxy pass"])) {
      reader.warnings.push({ name: host.name, code: "password" });
    }
  }
  if (kind !== "jump" || !str(source["jump ip"])) return false;
  const user = str(source["jump user"]);
  const hop = {
    host: str(source["jump ip"]),
    port: portOf(source["jump port"], "ssh"),
    ...(user ? { user } : {}),
  };
  host.hops = [jumpHost(reader, hop, host.folder, str(source["jump key"]))];
  return true;
}

function applySsh(
  reader: Reader,
  entry: Node,
  host: ParsedHost,
  jumped: boolean,
): void {
  if (str(entry["auth type"]) === "publickey") {
    attachKey(host, reader.files, str(entry["public key"]), reader.warnings);
  }
  const ssh = readArguments(str(entry.options));
  const sshOptions = {
    ...(ssh.agentForwarding ? { agentForwarding: true } : {}),
    ...(ssh.interval > 0 ? { keepaliveInterval: ssh.interval } : {}),
  };
  if (Object.keys(sshOptions).length) host.sshOptions = sshOptions;
  if (ssh.forwards.length) host.tunnels = ssh.forwards;
  if (ssh.unread) {
    reader.warnings.push({
      name: host.name,
      code: "proxyCommand",
      detail: ssh.unread,
    });
  }
  if (!jumped && ssh.hops.length) {
    host.hops = ssh.hops.map((hop) => jumpHost(reader, hop, host.folder, ""));
  }
  noteLeft(reader.warnings, host.name, ssh.left);
}

function readEntry(
  reader: Reader,
  document: Document,
  id: string,
  entry: Node,
): void {
  const name = nameOf(document, entry) || str(entry.ip) || id;
  const method = str(entry.method);
  const type = protocolOf(method);
  if (!type) {
    reader.skipped.push({ name, code: "protocol", detail: method });
    return;
  }
  const address = str(entry.ip);
  if (!address) {
    reader.skipped.push({ name, code: "noHost" });
    return;
  }
  const host: ParsedHost = {
    name,
    ip: address,
    port: portOf(entry.port, type),
    username: str(entry.user),
    folder: folderOf(document, entry),
    tags: [],
    notes: str(entry.description),
    connectionType: type,
  };
  if (str(entry.pass)) reader.warnings.push({ name, code: "password" });
  if (type === "rdp") {
    const domain = /(?:^|\s)(?:-d\s+|\/d:)([^\s]+)/.exec(str(entry.options));
    if (domain) host.domain = domain[1].replace(/^['"]|['"]$/g, "");
  }
  reader.hosts.push(host);
  const jumped = applyRoute(reader, document, entry, host);
  if (type === "ssh") applySsh(reader, entry, host, jumped);
}

export function parseAsbru(files: ImportFile[]): ParseOutput {
  const reader: Reader = {
    files,
    hosts: [],
    skipped: [],
    warnings: [],
    jumps: new Map(),
  };
  for (const file of files) {
    if (!looksLikeAsbru(file.content)) continue;
    const root = readYaml(file.content);
    const document: Document = {
      entries: node(root.environments ?? root),
      defaults: node(root.defaults),
      exported: "__PAC__EXPORTED__" in root,
    };
    for (const [id, value] of Object.entries(document.entries)) {
      const entry = node(value);
      if (id.startsWith("__PAC") || !("name" in entry)) continue;
      if (!Number(entry._is_group)) readEntry(reader, document, id, entry);
    }
  }
  const { hosts, skipped, warnings } = reader;
  return { hosts, skipped, warnings };
}
