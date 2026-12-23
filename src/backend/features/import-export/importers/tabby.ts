/**
 * Tabby's config.yaml (config version 8, checked against Tabby 1.0.238).
 * Saved passwords and keys are in its vault, which opens only with the vault
 * passphrase.
 */

import { createDecipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { load as loadYaml } from "js-yaml";
import { proxyCommandHops } from "../../../hosts/import/ssh-config.js";
import {
  attachKey,
  ImportFormatError,
  portOf,
  type ImportFile,
  type ImportWarning,
  type ParsedHost,
  type ParseOutput,
  type SkippedEntry,
} from "./types.js";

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

export function readYaml(text: string): Node {
  try {
    return node(loadYaml(text, { maxAliases: 1000 }));
  } catch (error) {
    throw new ImportFormatError(
      "unreadable",
      `The file is not valid YAML: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`,
    );
  }
}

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

export function parseTabby(
  files: ImportFile[],
  passphrase?: string,
): ParseOutput {
  const file = files.find((entry) => looksLikeTabby(entry.content)) ?? files[0];
  let config = readYaml(file.content);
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
  if (encrypted && vault) config = vault.config;

  const hosts: ParsedHost[] = [];
  const skipped: SkippedEntry[] = [];
  const warnings: ImportWarning[] = [];
  if (stored.contents && !vault) {
    warnings.push({ name: "Vault", code: "vault" });
  }

  const groups = new Map(
    list(config.groups).map((group) => [str(group.id), group]),
  );
  const folderOf = (id: string): string[] => {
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
  };

  const secret = (type: string, match: (key: Node) => boolean): string =>
    str(
      vault?.secrets.find(
        (entry) => entry.type === type && match(node(entry.key)),
      )?.value,
    );

  const defaults = node(config.profileDefaults);
  const indexById = new Map<string, number>();
  const jumpIds: [number, string][] = [];
  const implied = new Map<string, number>();

  for (const profile of list(config.profiles)) {
    const type = str(profile.type);
    const options = {
      ...node(node(defaults[type]).options),
      ...node(
        node(node(groups.get(str(profile.group))?.defaults)[type]).options,
      ),
      ...node(profile.options),
    };
    const name = str(profile.name) || str(options.host) || type;
    if (type !== "ssh" && type !== "telnet") {
      skipped.push({ name, code: "protocol", detail: type });
      continue;
    }
    const address = str(options.host);
    if (!address) {
      skipped.push({ name, code: "noHost" });
      continue;
    }
    const host: ParsedHost = {
      name,
      ip: address,
      port: portOf(options.port, type),
      username: type === "ssh" ? str(options.user) || "root" : "",
      folder: folderOf(str(profile.group)),
      tags: [],
      notes: "",
      connectionType: type,
    };
    const index = hosts.push(host) - 1;
    if (str(profile.id)) indexById.set(str(profile.id), index);
    if (type !== "ssh") continue;

    const password =
      str(options.password) ||
      secret(
        "ssh:password",
        (key) =>
          str(key.user) === host.username &&
          str(key.host) === address &&
          (!key.port || Number(key.port) === host.port),
      );
    if (password) host.password = password;

    const keys = Array.isArray(options.privateKeys) ? options.privateKeys : [];
    const first = str(keys[0]);
    if (first.startsWith("vault://")) {
      const value = secret("file", (key) => `vault://${str(key.id)}` === first);
      if (value) host.key = Buffer.from(value, "base64").toString("utf8");
      else {
        host.keyPath = first;
        warnings.push({ name, code: "vault" });
      }
    } else if (first) {
      attachKey(
        host,
        files,
        decodeURIComponent(first.replace(/^file:\/\//, "")),
        warnings,
      );
    }
    if (host.key) {
      const hash = createHash("sha512").update(host.key).digest("hex");
      const phrase = secret(
        "ssh:key-passphrase",
        (key) => str(key.hash) === hash,
      );
      if (phrase) host.keyPassword = phrase;
    }

    if (options.auth === "agent") host.agent = true;
    const interval = Math.round(Number(options.keepaliveInterval) / 1000);
    const count = Number(options.keepaliveCountMax);
    const sshOptions = {
      ...(options.agentForward === true ? { agentForwarding: true } : {}),
      ...(interval > 0 ? { keepaliveInterval: interval } : {}),
      ...(count > 0 ? { keepaliveCountMax: count } : {}),
    };
    if (Object.keys(sshOptions).length) host.sshOptions = sshOptions;

    const command = str(options.proxyCommand);
    if (str(options.jumpHost)) {
      jumpIds.push([index, str(options.jumpHost)]);
    } else if (command) {
      const hops = proxyCommandHops(command);
      if (!hops) {
        warnings.push({ name, code: "proxyCommand", detail: command });
        continue;
      }
      host.hops = hops.map((hop) => {
        const key = `${hop.user ?? ""}@${hop.host}:${hop.port ?? 22}`;
        let found = implied.get(key);
        if (found === undefined) {
          found =
            hosts.push({
              name: hop.host,
              ip: hop.host,
              port: hop.port ?? 22,
              username: hop.user ?? "",
              folder: host.folder,
              tags: [],
              notes: "",
              connectionType: "ssh",
              implied: true,
            }) - 1;
          implied.set(key, found);
        }
        return found;
      });
    }
  }

  for (const [index, id] of jumpIds) {
    const target = indexById.get(id);
    if (target === undefined) {
      warnings.push({ name: hosts[index].name, code: "jump", detail: id });
    } else {
      hosts[index].hops = [target];
    }
  }

  return { hosts, skipped, warnings };
}
