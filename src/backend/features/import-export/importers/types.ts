import type { PortForward } from "../../../hosts/import/port-forwards.js";
import type {
  ConnectionType,
  ImportWarning,
  SkippedEntry,
} from "../../../../types/app-import.js";

export {
  APP_FORMATS,
  type AppFormat,
  type ConnectionType,
  type ImportWarning,
  type SkippedEntry,
} from "../../../../types/app-import.js";

export interface ImportFile {
  /** File name, or its path inside a picked folder. */
  name: string;
  content: string;
}

/** One host read from another app, before it becomes a Termix row. */
export interface ParsedHost {
  name: string;
  ip: string;
  port: number;
  username: string;
  /** Folder path parts, outermost first. */
  folder: string[];
  tags: string[];
  notes: string;
  connectionType: ConnectionType;
  password?: string;
  /** Windows domain of an RDP login. */
  domain?: string;
  /** For Wake-on-LAN, as aa:bb:cc:dd:ee:ff. */
  mac?: string;
  /** Private key text, when it was in the import. */
  key?: string;
  keyPassword?: string;
  /** Where the key is, when only its path was. */
  keyPath?: string;
  /** Logs in with the SSH agent. */
  agent?: boolean;
  sshOptions?: {
    agentForwarding?: boolean;
    keepaliveInterval?: number;
    keepaliveCountMax?: number;
  };
  /** Direct jump hosts, first hop first, as indexes into the host list. */
  hops?: number[];
  /** Only there because another host jumps through it. */
  implied?: boolean;
  /** RDP security mode, and whether a self signed certificate is let through. */
  rdpSecurity?: string;
  rdpIgnoreCert?: boolean;
  /** RDP options, like an RD Gateway, under the names a host keeps them. */
  guacamoleConfig?: Record<string, string | boolean>;
  /** The SOCKS or HTTP proxy the connection goes through. */
  proxy?: ParsedProxy;
  /** The color the other app marks it with, as #rrggbb. */
  color?: string;
  /** Port forwards, saved as tunnels of the host. */
  tunnels?: PortForward[];
}

export interface ParsedProxy {
  type: "socks4" | "socks5" | "http";
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export interface ParseOutput {
  hosts: ParsedHost[];
  skipped: SkippedEntry[];
  warnings?: ImportWarning[];
}

/** One app hosts can be imported from. */
export interface Importer {
  looksLike(text: string): boolean;
  parse(files: ImportFile[], password?: string): ParseOutput;
}

export class ImportFormatError extends Error {
  constructor(
    readonly code:
      "needsPassword" | "wrongPassword" | "unreadable" | "unknownFormat",
    message: string,
  ) {
    super(message);
    this.name = "ImportFormatError";
  }
}

const DEFAULT_PORTS: Record<ConnectionType, number> = {
  ssh: 22,
  telnet: 23,
  rdp: 3389,
  vnc: 5900,
};

/** A port from text, or the protocol's default. */
export function portOf(value: unknown, type: ConnectionType): number {
  const port = Number.parseInt(String(value ?? ""), 10);
  return Number.isInteger(port) && port > 0 && port < 65536
    ? port
    : DEFAULT_PORTS[type];
}

/** Splits a folder path on any of the given separators. */
export function folderParts(path: string, separators = /[\\/]/): string[] {
  return path
    .split(separators)
    .map((part) => part.trim())
    .filter(Boolean);
}

const MAX_FOLDER_DEPTH = 32;

type Folders = Map<string, { name: string; parent: string }>;

/** A folder's id and its parents', outermost first. A loop ends the chain. */
export function folderChain(id: string, folders: Folders): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let next = id;
  while (folders.has(next) && !seen.has(next) && seen.size < MAX_FOLDER_DEPTH) {
    seen.add(next);
    chain.unshift(next);
    next = folders.get(next)!.parent;
  }
  return chain;
}

/** The names along a folder's chain. */
export function folderPath(id: string, folders: Folders): string[] {
  return folderChain(id, folders)
    .map((step) => folders.get(step)!.name.trim())
    .filter(Boolean);
}

/** "user@host" in a host field, as PuTTY and others allow. */
export function splitUserHost(host: string): { user: string; host: string } {
  const at = host.lastIndexOf("@");
  return at > 0
    ? { user: host.slice(0, at), host: host.slice(at + 1) }
    : { user: "", host };
}

/** A Windows "DOMAIN\\user" login keeps the two apart. */
export function splitDomain(host: ParsedHost): void {
  const slash = host.username.indexOf("\\");
  if (slash <= 0) return;
  host.domain = host.username.slice(0, slash);
  host.username = host.username.slice(slash + 1);
}

/** The text of a picked key file that a path in the import points at. */
function findKeyFile(files: ImportFile[], path: string): string | undefined {
  const parts = (value: string) => value.split(/[\\/]/).filter(Boolean);
  const wanted = parts(path);
  const name = wanted[wanted.length - 1];
  if (!name) return undefined;
  let best: ImportFile | undefined;
  let score = 0;
  for (const file of files) {
    const own = parts(file.name);
    let same = 0;
    while (
      same < own.length &&
      same < wanted.length &&
      own[own.length - 1 - same] === wanted[wanted.length - 1 - same]
    ) {
      same++;
    }
    if (same > score && /PRIVATE KEY|PuTTY-User-Key-File/.test(file.content)) {
      best = file;
      score = same;
    }
  }
  return best?.content;
}

/** Fills a host's key from the picked files, or says it has to be added. */
export function attachKey(
  host: ParsedHost,
  files: ImportFile[],
  path: string,
  warnings: ImportWarning[],
): void {
  if (!path) return;
  const key = findKeyFile(files, path);
  if (key) {
    host.key = key;
    return;
  }
  host.keyPath = path;
  warnings.push({ name: host.name, code: "keyFile", detail: path });
}

/** Lists what a connection had that Termix does not bring over. */
export function noteLeft(
  warnings: ImportWarning[],
  name: string,
  left: string[],
): void {
  if (!left.length) return;
  warnings.push({ name, code: "notTaken", detail: left.join(", ") });
}

/** A jump host named by address. */
export interface JumpTarget {
  host: string;
  port?: number;
  username?: string;
}

/**
 * Adds the jump hosts a file only names by address, one per login. Returns
 * the index to put in a host's hops.
 */
export function jumpHostAdder(
  hosts: ParsedHost[],
): (target: JumpTarget, folder: string[]) => number {
  const known = new Map<string, number>();
  return (target, folder) => {
    const port = target.port || DEFAULT_PORTS.ssh;
    const username = target.username ?? "";
    const key = `${username}@${target.host}:${port}`;
    let index = known.get(key);
    if (index === undefined) {
      index =
        hosts.push({
          name: target.host,
          ip: target.host,
          port,
          username,
          folder,
          tags: [],
          notes: "",
          connectionType: "ssh",
          implied: true,
        }) - 1;
      known.set(key, index);
    }
    return index;
  };
}
