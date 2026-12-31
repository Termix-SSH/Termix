/**
 * Tabby's config.yaml (config version 8, checked against Tabby 1.0.238).
 * Saved passwords and keys are in its vault, which opens only with the vault
 * passphrase.
 */

import { createDecipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { portForward } from "../../../hosts/import/port-forwards.js";
import { proxyCommandHops } from "../../../hosts/import/ssh-config.js";
import {
  attachKey,
  ImportFormatError,
  jumpHostAdder,
  noteLeft,
  portOf,
  type ImportFile,
  type ImportWarning,
  type ParsedHost,
  type ParseOutput,
  type SkippedEntry,
} from "./types.js";
import { readYaml } from "./yaml.js";

type Node = Record<string, unknown>;

export function looksLikeTabby(text: string): boolean {
  return (
    /^profiles:/m.test(text) || (/^vault:/m.test(text) && /keySalt/.test(text))
  );
}

const node = (value: unknown): Node =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Node)
    : {};

const list = (value: unknown): Node[] =>
  Array.isArray(value) ? value.map(node) : [];

const str = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

interface Vault {
  config: Node;
  secrets: Node[];
}

/** AES-256-CBC with a PBKDF2 key, as Tabby's VaultService writes it. */
function openVault(stored: Node, passphrase: string): Vault {
  try {
    const key = pbkdf2Sync(
      passphrase,
      Buffer.from(str(stored.keySalt), "hex"),
      100_000,
      32,
      "sha512",
    );
    const decipher = createDecipheriv(
      "aes-256-cbc",
      key,
      Buffer.from(str(stored.iv), "hex"),
    );
    const plain = Buffer.concat([
      decipher.update(Buffer.from(str(stored.contents), "base64")),
      decipher.final(),
    ]).toString("utf8");
    const vault = node(JSON.parse(plain));
    return { config: node(vault.config), secrets: list(vault.secrets) };
  } catch {
    throw new ImportFormatError(
      "wrongPassword",
      "The vault passphrase is wrong",
    );
  }
}

interface Reader {
  files: ImportFile[];
  vault: Vault | null;
  hosts: ParsedHost[];
  skipped: SkippedEntry[];
  warnings: ImportWarning[];
  groups: Map<string, Node>;
  defaults: Node;
  indexById: Map<string, number>;
  /** Jumps to another profile, by its id. */
  jumpIds: [number, string][];
  jump: ReturnType<typeof jumpHostAdder>;
}

function folderOf({ groups }: Reader, id: string): string[] {
  const path: string[] = [];
  const seen = new Set<string>();
  let next = id;
  while (groups.has(next) && !seen.has(next)) {
    seen.add(next);
    const group = groups.get(next)!;
    if (str(group.name)) path.unshift(str(group.name));
    next = str(group.parentGroupId);
  }
  // Before config version 5 a profile carried the group's name.
  return path.length || !id ? path : [id];
}

function secretOf(
  { vault }: Reader,
  type: string,
  match: (key: Node) => boolean,
): string {
  return str(
    vault?.secrets.find(
      (entry) => entry.type === type && match(node(entry.key)),
    )?.value,
  );
}

function applyKey(host: ParsedHost, options: Node, reader: Reader): void {
  const keys = Array.isArray(options.privateKeys) ? options.privateKeys : [];
  const first = str(keys[0]);
  if (first.startsWith("vault://")) {
    const value = secretOf(
      reader,
      "file",
      (key) => `vault://${str(key.id)}` === first,
    );
    if (value) host.key = Buffer.from(value, "base64").toString("utf8");
    else {
      host.keyPath = first;
      reader.warnings.push({ name: host.name, code: "vault" });
    }
  } else if (first) {
    attachKey(
      host,
      reader.files,
      decodeURIComponent(first.replace(/^file:\/\//, "")),
      reader.warnings,
    );
  }
  if (!host.key) return;
  const hash = createHash("sha512").update(host.key).digest("hex");
  const phrase = secretOf(
    reader,
    "ssh:key-passphrase",
    (key) => str(key.hash) === hash,
  );
  if (phrase) host.keyPassword = phrase;
}

function applyLogin(host: ParsedHost, options: Node, reader: Reader): void {
  const password =
    str(options.password) ||
    secretOf(
      reader,
      "ssh:password",
      (key) =>
        str(key.user) === host.username &&
        str(key.host) === host.ip &&
        (!key.port || Number(key.port) === host.port),
    );
  if (password) host.password = password;
  applyKey(host, options, reader);
  if (options.auth === "agent") host.agent = true;
}

function applyOptions(host: ParsedHost, options: Node): void {
  const interval = Math.round(Number(options.keepaliveInterval) / 1000);
  const count = Number(options.keepaliveCountMax);
  const sshOptions = {
    ...(options.agentForward === true ? { agentForwarding: true } : {}),
    ...(interval > 0 ? { keepaliveInterval: interval } : {}),
    ...(count > 0 ? { keepaliveCountMax: count } : {}),
  };
  if (Object.keys(sshOptions).length) host.sshOptions = sshOptions;

  const socks = str(options.socksProxyHost);
  const http = str(options.httpProxyHost);
  if (socks) {
    host.proxy = {
      type: "socks5",
      host: socks,
      port: Number(options.socksProxyPort) || 1080,
    };
  } else if (http) {
    host.proxy = {
      type: "http",
      host: http,
      port: Number(options.httpProxyPort) || 8080,
    };
  }
}

/** Port forwards, and what is listed as left out. */
function applyExtras(host: ParsedHost, options: Node, reader: Reader): void {
  const left: string[] = [];
  for (const entry of list(options.forwardedPorts)) {
    const type = str(entry.type).toLowerCase();
    const forward = portForward(
      type === "remote" || type === "dynamic" ? type : "local",
      str(entry.port),
      `${str(entry.targetAddress)}:${str(entry.targetPort)}`,
    );
    if (forward) (host.tunnels ??= []).push(forward);
    else left.push(`Port forwarding ${str(entry.port)}`);
  }
  if (list(options.scripts).length) left.push("Login scripts");
  noteLeft(reader.warnings, host.name, left);
}

/** Another profile by its id, or the hops of a proxy command. */
function applyJump(index: number, options: Node, reader: Reader): void {
  const host = reader.hosts[index];
  const command = str(options.proxyCommand);
  if (str(options.jumpHost)) {
    reader.jumpIds.push([index, str(options.jumpHost)]);
    return;
  }
  if (!command) return;
  const hops = proxyCommandHops(command);
  if (!hops) {
    reader.warnings.push({
      name: host.name,
      code: "proxyCommand",
      detail: command,
    });
    return;
  }
  host.hops = hops.map((hop) =>
    reader.jump(
      { host: hop.host, port: hop.port, username: hop.user },
      host.folder,
    ),
  );
}

function readProfile(profile: Node, reader: Reader): void {
  const type = str(profile.type);
  const group = node(reader.groups.get(str(profile.group)));
  const options = {
    ...node(node(reader.defaults[type]).options),
    ...node(node(node(group.defaults)[type]).options),
    ...node(profile.options),
  };
  const name = str(profile.name) || str(options.host) || type;
  if (type !== "ssh" && type !== "telnet") {
    reader.skipped.push({ name, code: "protocol", detail: type });
    return;
  }
  const address = str(options.host);
  if (!address) {
    reader.skipped.push({ name, code: "noHost" });
    return;
  }
  const color = str(profile.color);
  const host: ParsedHost = {
    name,
    ip: address,
    port: portOf(options.port, type),
    username: type === "ssh" ? str(options.user) || "root" : "",
    folder: folderOf(reader, str(profile.group)),
    tags: [],
    notes: "",
    connectionType: type,
    ...(/^#[0-9a-f]{6}$/i.test(color) ? { color } : {}),
  };
  const index = reader.hosts.push(host) - 1;
  if (str(profile.id)) reader.indexById.set(str(profile.id), index);
  if (type !== "ssh") return;
  applyLogin(host, options, reader);
  applyOptions(host, options);
  applyExtras(host, options, reader);
  applyJump(index, options, reader);
}

/** The config, opened when the vault holds all of it. */
function readConfig(
  file: ImportFile,
  passphrase: string | undefined,
): { config: Node; vault: Vault | null; locked: boolean } {
  const config = readYaml(file.content);
  const stored = node(config.vault);
  const encrypted = config.encrypted === true;
  if (encrypted && !passphrase) {
    throw new ImportFormatError(
      "needsPassword",
      "This config is encrypted with the vault passphrase",
    );
  }
  const vault =
    stored.contents && passphrase ? openVault(stored, passphrase) : null;
  return {
    config: encrypted && vault ? vault.config : config,
    vault,
    locked: !!stored.contents && !vault,
  };
}

export function parseTabby(
  files: ImportFile[],
  passphrase?: string,
): ParseOutput {
  const file = files.find((entry) => looksLikeTabby(entry.content)) ?? files[0];
  const { config, vault, locked } = readConfig(file, passphrase);
  const hosts: ParsedHost[] = [];
  const reader: Reader = {
    files,
    vault,
    hosts,
    skipped: [],
    warnings: locked ? [{ name: "Vault", code: "vault" }] : [],
    groups: new Map(list(config.groups).map((group) => [str(group.id), group])),
    defaults: node(config.profileDefaults),
    indexById: new Map(),
    jumpIds: [],
    jump: jumpHostAdder(hosts),
  };
  for (const profile of list(config.profiles)) readProfile(profile, reader);

  for (const [index, id] of reader.jumpIds) {
    const target = reader.indexById.get(id);
    if (target === undefined) {
      reader.warnings.push({
        name: hosts[index].name,
        code: "jump",
        detail: id,
      });
    } else {
      hosts[index].hops = [target];
    }
  }

  return { hosts, skipped: reader.skipped, warnings: reader.warnings };
}
