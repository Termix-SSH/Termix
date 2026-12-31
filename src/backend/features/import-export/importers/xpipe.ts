/**
 * An XPipe vault folder (.xpipe/storage, checked against XPipe 25.5). Each
 * connection is a folder with entry.json and store.json. Secrets are sealed
 * with the vault key and are left alone.
 */

import {
  attachKey,
  folderPath,
  ImportFormatError,
  portOf,
  splitDomain,
  type ConnectionType,
  type ImportFile,
  type ImportWarning,
  type ParsedHost,
  type ParseOutput,
} from "./types.js";

type Node = Record<string, unknown>;

const CONNECTIONS: Record<string, ConnectionType> = {
  ssh: "ssh",
  sshConfigHost: "ssh",
  sshConfigString: "ssh",
  rdpSimple: "rdp",
  rdpTunnel: "rdp",
  vncDirect: "vnc",
  vnc: "vnc",
};

/** Entries that are not connections, so leaving them out needs no word. */
const NOT_CONNECTIONS =
  /^(?:local|script|sftp|abstractHost|rdpGateway|desktopApplication)$|(?:Identity|Group|Install|Installation|CategoryStore)$/;

/** The colors XPipe marks a connection with, as it shows them. */
const COLORS: Record<string, string> = {
  red: "#8b0000",
  orange: "#cc6600",
  yellow: "#999922",
  green: "#006400",
  cyan: "#00ffff",
  blue: "#00008b",
  purple: "#ee82ee",
};

/** XPipe's own category, which would only be a folder with everything in it. */
const DEFAULT_CATEGORY = "97458c07-75c0-4f9d-a06e-92d8cdf67c40";

const VAULT_FILE =
  /^(.*?)(?:^|[\\/])(stores|categories)[\\/]([^\\/]+)[\\/](entry\.json|store\.json|notes\.md|category\.json)$/;

export function looksLikeXpipe(text: string): boolean {
  return (
    /^\uFEFF?\s*\{/.test(text) &&
    /"(?:categoryUuid|parentUuid|encryptAllVaultData)"\s*:/.test(text)
  );
}

const record = (value: unknown): Node =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Node)
    : {};

const str = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** A value XPipe sealed with the vault key. */
const isSealed = (value: unknown): boolean =>
  Array.isArray(record(value).secrets);

function json(text: string): Node | null {
  try {
    return record(JSON.parse(text.replace(/^\uFEFF/, "")));
  } catch {
    return null;
  }
}

interface Entry {
  id: string;
  name: string;
  category: string;
  tags: string[];
  notes: string;
  color?: string;
  /** Missing when sealed or unreadable. */
  store?: Node;
  sealed: boolean;
}

interface Vault {
  entries: Map<string, Entry>;
  folders: Map<string, { name: string; parent: string }>;
}

function entryOf(id: string, parts: Map<string, string>): Entry {
  const entry = json(parts.get("entry") ?? "");
  const store = json(parts.get("store") ?? "");
  const sealed = isSealed(entry) || isSealed(store);
  return {
    id,
    name: str(entry?.name),
    category: str(entry?.categoryUuid),
    tags: Array.isArray(entry?.tags) ? entry.tags.map(str).filter(Boolean) : [],
    notes: parts.get("notes")?.trim() ?? "",
    color: COLORS[str(entry?.color)],
    store: store && !isSealed(store) && str(store.type) ? store : undefined,
    sealed,
  };
}

function readVault(files: ImportFile[]): Vault {
  const stores = new Map<string, Map<string, string>>();
  const folders: Vault["folders"] = new Map();
  for (const file of files) {
    const [, , kind, id, part] = VAULT_FILE.exec(file.name) ?? [];
    if (kind === "stores") {
      const parts = stores.get(id) ?? new Map<string, string>();
      parts.set(part.slice(0, part.indexOf(".")), file.content);
      stores.set(id, parts);
    } else if (part === "category.json") {
      const category = json(file.content);
      const parent = str(category?.parentUuid);
      // The top categories and the default one add nothing to a path.
      const name = parent && id !== DEFAULT_CATEGORY ? str(category?.name) : "";
      folders.set(id, { name, parent });
    }
  }
  const entries = new Map(
    [...stores]
      .filter(([, parts]) => parts.has("entry"))
      .map(([id, parts]) => [id, entryOf(id, parts)]),
  );
  if (!entries.size) {
    throw new ImportFormatError(
      "unreadable",
      "Pick the whole XPipe storage folder, the one with stores and categories in it",
    );
  }
  if ([...entries.values()].every((entry) => entry.sealed && !entry.name)) {
    throw new ImportFormatError(
      "unreadable",
      "The whole XPipe vault is encrypted, so nothing in it can be read. Turn off Encrypt all vault data in XPipe first",
    );
  }
  return { entries, folders };
}

/** A host is one address, or the chosen one of several. */
const addressText = (value: unknown): string =>
  str(value) || str(record(value).value);

const storeOf = (vault: Vault, id: unknown): Node =>
  vault.entries.get(str(id))?.store ?? {};

/** Where a connection goes and what it goes through. */
function routeOf(
  vault: Vault,
  store: Node,
): { address: string; gateway: string } {
  const type = str(store.type);
  if (type === "vnc" || type === "rdpTunnel") {
    // Reached on the far side of an SSH login.
    const gateway = str(store.tunnelHost) || str(store.system);
    const ssh = CONNECTIONS[str(storeOf(vault, gateway).type)] === "ssh";
    return { address: ssh ? "127.0.0.1" : "", gateway };
  }
  const saved = storeOf(vault, store.associatedHost);
  return {
    address: addressText(store.host) || addressText(saved.host),
    gateway: str(store.gateway) || str(saved.gateway),
  };
}

/** The login a connection holds or points at. */
function loginOf(vault: Vault, value: unknown): Node | null {
  const identity = record(value);
  if (str(identity.type) === "inPlace") return record(identity.identityStore);
  if (str(identity.type) !== "ref") return {};
  let target = vault.entries.get(str(identity.ref));
  const listed = target?.store?.identities;
  if (Array.isArray(listed)) target = vault.entries.get(str(listed[0]));
  return target?.store ?? null;
}

const AGENTS = new Set([
  "sshAgent",
  "pageant",
  "customAgent",
  "gpgAgent",
  "otherExternal",
  "passwordManagerAgent",
]);

/** Fills the key and says if a password or key stayed behind. */
function addSecrets(
  host: ParsedHost,
  login: Node,
  files: ImportFile[],
  warnings: ImportWarning[],
): void {
  const password = record(login.password);
  const kind = str(password.type);
  let sealed =
    isSealed(login.password) ||
    (!!kind && kind !== "none" && kind !== "prompt");
  if (host.connectionType === "ssh") {
    const key = record(login.sshIdentity);
    const type = str(key.type);
    if (type === "file" || type === "certificateFile") {
      const path = str(key.file).replace("<XPIPE_DATA>", "data");
      attachKey(host, files, path, warnings);
    } else if (type === "inPlaceKey" || isSealed(login.sshIdentity)) {
      sealed = true;
    } else if (AGENTS.has(type)) {
      host.agent = true;
    }
  }
  if (sealed) warnings.push({ name: host.name, code: "sealed" });
}

/** The options of an SSH config block that a host has a place for. */
function sshOptions(store: Node): Map<string, string> {
  const pairs: [string, string][] = [];
  const listed = record(store.hostEntry).config;
  if (Array.isArray(listed)) {
    for (const item of listed.map(record)) {
      pairs.push([str(item.key), str(item.value)]);
    }
  }
  for (const line of str(store.content).split("\n")) {
    const [, key, value] =
      /^\s*([A-Za-z]+)(?:\s*=\s*|\s+)(.*)$/.exec(line) ?? [];
    if (key) pairs.push([key, value]);
  }
  const out = new Map<string, string>();
  for (const [key, value] of pairs) {
    const name = key.toLowerCase();
    if (!out.has(name)) out.set(name, value.trim().replace(/^"|"$/g, ""));
  }
  return out;
}

/** A connection written as an SSH config block. */
function fromSshOptions(
  host: ParsedHost,
  store: Node,
  files: ImportFile[],
  warnings: ImportWarning[],
): void {
  const options = sshOptions(store);
  host.ip = options.get("hostname") ?? str(record(store.hostEntry).name);
  host.port = portOf(options.get("port"), "ssh");
  host.username ||= options.get("user") ?? "";
  attachKey(host, files, options.get("identityfile") ?? "", warnings);
  const jump = options.get("proxyjump") ?? options.get("proxycommand");
  if (jump) {
    warnings.push({ name: host.name, code: "proxyJump", detail: jump });
  }
}

function hostOf(
  vault: Vault,
  entry: Entry,
  type: ConnectionType,
  files: ImportFile[],
  warnings: ImportWarning[],
): { host: ParsedHost; gateway: string } {
  const store = entry.store!;
  const { address, gateway } = routeOf(vault, store);
  const host: ParsedHost = {
    name: entry.name || address,
    ip: address,
    port: portOf(store.port, type),
    username: "",
    folder: folderPath(entry.category, vault.folders),
    tags: entry.tags,
    notes: entry.notes,
    connectionType: type,
    ...(entry.color ? { color: entry.color } : {}),
  };
  const login = loginOf(vault, store.identity);
  if (login) {
    host.username = str(login.username);
    addSecrets(host, login, files, warnings);
  } else {
    warnings.push({ name: host.name, code: "sealed" });
  }
  if (/^sshConfig(?:Host|String)$/.test(str(store.type))) {
    fromSshOptions(host, store, files, warnings);
  }
  if (type === "rdp") splitDomain(host);
  return { host, gateway };
}

/** Jump hosts and RD Gateways, once every connection has its index. */
function linkGateways(
  vault: Vault,
  out: ParseOutput,
  gateways: [number, string][],
  indexOf: Map<string, number>,
): void {
  for (const [index, id] of gateways) {
    const host = out.hosts[index];
    const gateway = storeOf(vault, id);
    if (str(gateway.type) === "rdpGateway" && host.connectionType === "rdp") {
      const username = str(loginOf(vault, gateway.identity)?.username);
      host.guacamoleConfig = {
        "gateway-hostname": routeOf(vault, gateway).address,
        ...(username ? { "gateway-username": username } : {}),
      };
      continue;
    }
    const target = indexOf.get(id);
    if (target === undefined || out.hosts[target].connectionType !== "ssh") {
      out.warnings!.push({ name: host.name, code: "jump" });
    } else {
      host.hops = [target];
    }
  }
}

/** Why an entry is left out, or nothing when it is a connection to read. */
function skipOf(entry: Entry): ParseOutput["skipped"][number] | null {
  const name = entry.name || entry.id;
  if (!entry.store) {
    return { name, code: entry.sealed ? "sealed" : "invalid" };
  }
  const type = str(entry.store.type);
  if (Object.hasOwn(CONNECTIONS, type)) return null;
  if (type === "sshConfig") return { name, code: "sshConfig" };
  return { name, code: "protocol", detail: type };
}

export function parseXpipe(files: ImportFile[]): ParseOutput {
  const vault = readVault(files);
  const warnings: ImportWarning[] = [];
  const out: ParseOutput = { hosts: [], skipped: [], warnings };
  const indexOf = new Map<string, number>();
  const gateways: [number, string][] = [];

  for (const entry of vault.entries.values()) {
    const type = str(entry.store?.type);
    if (NOT_CONNECTIONS.test(type)) continue;
    const skip = skipOf(entry);
    if (skip) {
      out.skipped.push(skip);
      continue;
    }
    const { host, gateway } = hostOf(
      vault,
      entry,
      CONNECTIONS[type],
      files,
      warnings,
    );
    if (!host.ip) {
      out.skipped.push({ name: host.name || entry.id, code: "noHost" });
      continue;
    }
    const index = out.hosts.push(host) - 1;
    indexOf.set(entry.id, index);
    if (gateway) gateways.push([index, gateway]);
  }

  linkGateways(vault, out, gateways, indexOf);
  return out;
}
