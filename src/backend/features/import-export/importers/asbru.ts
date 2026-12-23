/**
 * Asbru Connection Manager YAML, both a whole asbru.yml and an exported
 * selection (checked against Asbru 6.4.1). Its passwords are encrypted with
 * Asbru's own cipher and are not read.
 */

import {
  parseJumpList,
  proxyCommandHops,
  words,
  type SshConfigHop,
} from "../../../hosts/import/ssh-config.js";
import { readYaml } from "./tabby.js";
import {
  attachKey,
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

/** What the ssh arguments of a connection say about jumps and forwarding. */
function readOptions(options: string): {
  agentForwarding: boolean;
  interval: number;
  hops: SshConfigHop[];
  unread?: string;
} {
  const args = words(options);
  const out = {
    agentForwarding: false,
    interval: 0,
    hops: [] as SshConfigHop[],
    unread: undefined as string | undefined,
  };
  const jump = (written: string, list: SshConfigHop[] | null) => {
    if (list) out.hops = list;
    else out.unread = written;
  };
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === "-A") out.agentForwarding = true;
    if (flag === "-J") {
      const value = args[++i] ?? "";
      jump(`-J ${value}`, parseJumpList(value));
    }
    if (flag !== "-o") continue;
    const option = args[++i] ?? "";
    const match = /^([^=\s]+)(?:=|\s+)(.*)$/.exec(option);
    if (!match) continue;
    const [, key, value] = match;
    if (/^proxycommand$/i.test(key)) jump(option, proxyCommandHops(value));
    if (/^proxyjump$/i.test(key)) jump(option, parseJumpList(value));
    if (/^serveraliveinterval$/i.test(key)) out.interval = Number(value) || 0;
    if (/^forwardagent$/i.test(key)) {
      out.agentForwarding = value.toLowerCase() === "yes";
    }
  }
  return out;
}

export function parseAsbru(files: ImportFile[]): ParseOutput {
  const hosts: ParsedHost[] = [];
  const skipped: SkippedEntry[] = [];
  const warnings: ImportWarning[] = [];
  const jumps = new Map<string, number>();

  for (const file of files) {
    if (!looksLikeAsbru(file.content)) continue;
    const root = readYaml(file.content);
    const defaults = node(root.defaults);
    const exported = "__PAC__EXPORTED__" in root;
    const entries = node(root.environments ?? root);
    // An exported selection is renamed "name - copy" by Asbru itself.
    const nameOf = (entry: Node) =>
      exported ? str(entry.name).replace(/ - copy$/, "") : str(entry.name);

    const folderOf = (entry: Node): string[] => {
      const path: string[] = [];
      const seen = new Set<string>();
      let id = str(entry.parent);
      while (id && !id.startsWith("__PAC__") && !seen.has(id)) {
        seen.add(id);
        const parent = node(entries[id]);
        if (nameOf(parent)) path.unshift(nameOf(parent));
        id = str(parent.parent);
      }
      return path;
    };

    const jumpHost = (hop: SshConfigHop, folder: string[], key: string) => {
      const id = `${hop.user ?? ""}@${hop.host}:${hop.port ?? 22}`;
      let index = jumps.get(id);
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
        attachKey(host, files, key || (hop.identityFile ?? ""), warnings);
        index = hosts.push(host) - 1;
        jumps.set(id, index);
      }
      return index;
    };

    for (const [id, value] of Object.entries(entries)) {
      const entry = node(value);
      if (id.startsWith("__PAC") || !("name" in entry)) continue;
      if (Number(entry._is_group)) continue;
      const name = nameOf(entry) || str(entry.ip) || id;
      const method = str(entry.method);
      const type = protocolOf(method);
      if (!type) {
        skipped.push({ name, code: "protocol", detail: method });
        continue;
      }
      const address = str(entry.ip);
      if (!address) {
        skipped.push({ name, code: "noHost" });
        continue;
      }
      const host: ParsedHost = {
        name,
        ip: address,
        port: portOf(entry.port, type),
        username: str(entry.user),
        folder: folderOf(entry),
        tags: [],
        notes: str(entry.description),
        connectionType: type,
      };
      if (str(entry.pass)) warnings.push({ name, code: "password" });
      const options = str(entry.options);
      if (type === "rdp") {
        const domain = /(?:^|\s)(?:-d\s+|\/d:)([^\s]+)/.exec(options);
        if (domain) host.domain = domain[1].replace(/^['"]|['"]$/g, "");
      }
      if (type === "ssh" && str(entry["auth type"]) === "publickey") {
        attachKey(host, files, str(entry["public key"]), warnings);
      }

      const own = hosts.push(host) - 1;
      // 0 follows the global setting, 3 is a jump server, 1 is SOCKS.
      const source = Number(entry["use proxy"]) === 0 ? defaults : entry;
      const viaJump = Number(source["use proxy"]) === 3;
      const ssh = type === "ssh" ? readOptions(options) : null;
      if (ssh) {
        const sshOptions = {
          ...(ssh.agentForwarding ? { agentForwarding: true } : {}),
          ...(ssh.interval > 0 ? { keepaliveInterval: ssh.interval } : {}),
        };
        if (Object.keys(sshOptions).length) host.sshOptions = sshOptions;
        if (ssh.unread) {
          warnings.push({ name, code: "proxyCommand", detail: ssh.unread });
        }
      }
      if (viaJump && str(source["jump ip"])) {
        const hop = {
          host: str(source["jump ip"]),
          port: portOf(source["jump port"], "ssh"),
          ...(str(source["jump user"])
            ? { user: str(source["jump user"]) }
            : {}),
        };
        hosts[own].hops = [jumpHost(hop, host.folder, str(source["jump key"]))];
      } else if (ssh?.hops.length) {
        hosts[own].hops = ssh.hops.map((hop) => jumpHost(hop, host.folder, ""));
      }
    }
  }

  return { hosts, skipped, warnings };
}
