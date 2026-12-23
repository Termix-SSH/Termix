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
  /** RDP options, like an RD Gateway, under the names a host keeps them. */
  guacamoleConfig?: Record<string, string>;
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

/** "user@host" in a host field, as PuTTY and others allow. */
export function splitUserHost(host: string): { user: string; host: string } {
  const at = host.lastIndexOf("@");
  return at > 0
    ? { user: host.slice(0, at), host: host.slice(at + 1) }
    : { user: "", host };
}

/** The text of a picked key file that a path in the import points at. */
export function findKeyFile(
  files: ImportFile[],
  path: string,
): string | undefined {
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
