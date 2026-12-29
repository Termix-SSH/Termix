/**
 * Nexterm (github.com/gnmyt/Nexterm), from a plain SQL dump of its SQLite or
 * MySQL database. Saved secrets are AES-256-GCM under the server's
 * ENCRYPTION_KEY, which is asked for like a password.
 */

import { createDecipheriv } from "node:crypto";
import {
  mentionsTable,
  readSqlTables,
  sqlText,
  type SqlRow,
} from "./sql-dump.js";
import {
  folderChain,
  folderPath,
  ImportFormatError,
  portOf,
  splitDomain,
  type ConnectionType,
  type ImportFile,
  type ParsedHost,
  type ParseOutput,
} from "./types.js";

const TABLES = [
  "entries",
  "folders",
  "identities",
  "entries_identities",
  "credentials",
  "folder_identity_profiles",
  "tags",
  "entry_tags",
];

const PROTOCOLS: Record<string, ConnectionType> = {
  ssh: "ssh",
  sftp: "ssh",
  telnet: "telnet",
  rdp: "rdp",
  vnc: "vnc",
};

/** What a folder never hands down to its entries. */
const NOT_INHERITED = new Set([
  "protocol",
  "ip",
  "macAddress",
  "wolBroadcastAddress",
  "nodeName",
  "vmid",
]);

type Config = Record<string, unknown>;

export function looksLikeNexterm(text: string): boolean {
  return (
    mentionsTable(text, "entries_identities") ||
    (mentionsTable(text, "entries") &&
      mentionsTable(text, "folders") &&
      /\brenderer\b/.test(text))
  );
}

const record = (value: unknown): Config =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Config)
    : {};

const str = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

function json(value: string): Config {
  try {
    return record(JSON.parse(value));
  } catch {
    return {};
  }
}

function keyFrom(password: string | undefined): Buffer | null {
  if (!password) return null;
  if (!/^[0-9a-fA-F]{64}$/.test(password.trim())) {
    throw new ImportFormatError(
      "wrongPassword",
      "The ENCRYPTION_KEY is 64 characters of 0 to 9 and a to f",
    );
  }
  return Buffer.from(password.trim(), "hex");
}

/** Opens sealed secrets and counts what would not open. */
class Secrets {
  private opened = 0;
  private failed = 0;
  /** A secret was there and no key was given. */
  locked = false;

  constructor(private readonly key: Buffer | null) {}

  /** The secret, "" without a key, or null when it would not open. */
  open(row: SqlRow): string | null {
    const sealed = row.secretencrypted;
    if (!sealed) return "";
    if (!this.key) {
      this.locked = true;
      return "";
    }
    if (typeof sealed === "string" && !/^(?:[0-9a-f]{2})+$/i.test(sealed)) {
      throw new ImportFormatError(
        "unreadable",
        "The saved secrets did not survive the dump. Make it with mysqldump --hex-blob",
      );
    }
    try {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        this.key,
        Buffer.from(sqlText(row.secretiv), "hex"),
        { authTagLength: 16 },
      );
      decipher.setAuthTag(Buffer.from(sqlText(row.secretauthtag), "hex"));
      const plain = Buffer.concat([
        decipher.update(
          typeof sealed === "string" ? Buffer.from(sealed, "hex") : sealed,
        ),
        decipher.final(),
      ]);
      this.opened++;
      return plain.toString("utf8");
    } catch {
      this.failed++;
      return null;
    }
  }

  /** Nothing opening at all means the key is not this server's. */
  check(): void {
    if (this.failed && !this.opened) {
      throw new ImportFormatError(
        "wrongPassword",
        "The ENCRYPTION_KEY does not open this dump",
      );
    }
  }
}

function groupBy(rows: SqlRow[], column: string): Map<string, SqlRow[]> {
  const out = new Map<string, SqlRow[]>();
  for (const row of rows) {
    const key = sqlText(row[column]);
    const list = out.get(key) ?? [];
    list.push(row);
    out.set(key, list);
  }
  return out;
}

const byId = (rows: SqlRow[]) =>
  new Map(rows.map((row) => [sqlText(row.id), row]));

function readDatabase(text: string) {
  const tables = readSqlTables(text, TABLES);
  const rows = (name: string) => tables.get(name)!;
  const folders = new Map(
    rows("folders").map((row) => [
      sqlText(row.id),
      { name: sqlText(row.name), parent: sqlText(row.parentid) },
    ]),
  );
  const profiles = new Map(
    rows("folders").map((row) => [
      sqlText(row.id),
      record(
        record(json(sqlText(row.config)).__nextermInheritance).profiles ?? {},
      ),
    ]),
  );
  const links = groupBy(rows("entries_identities"), "entryid");
  for (const list of links.values()) {
    list.sort(
      (a, b) =>
        Number(sqlText(b.isdefault)) - Number(sqlText(a.isdefault)) ||
        sqlText(a.createdat).localeCompare(sqlText(b.createdat)),
    );
  }
  const folderLogins = groupBy(rows("folder_identity_profiles"), "folderid");
  for (const list of folderLogins.values()) {
    list.sort(
      (a, b) => Number(sqlText(a.position)) - Number(sqlText(b.position)),
    );
  }
  return {
    entries: rows("entries"),
    folders,
    profiles,
    links,
    folderLogins,
    identities: byId(rows("identities")),
    credentials: groupBy(rows("credentials"), "identityid"),
    tags: byId(rows("tags")),
    entryTags: groupBy(rows("entry_tags"), "entryid"),
  };
}

type Database = ReturnType<typeof readDatabase>;

/** An entry's settings over the ones its folders hand down. */
function settingsOf(db: Database, entry: SqlRow): Config {
  const own = json(sqlText(entry.config));
  const protocol = str(own.protocol);
  const out: Config = {};
  for (const id of folderChain(sqlText(entry.folderid), db.folders)) {
    const profile = record(db.profiles.get(id)?.[protocol]);
    for (const [key, value] of Object.entries(profile)) {
      if (!NOT_INHERITED.has(key)) out[key] = value;
    }
  }
  return { ...out, ...own };
}

/** The entry's own login, or the one its nearest folder has for it. */
function identityOf(
  db: Database,
  entry: SqlRow,
  protocol: string,
): SqlRow | undefined {
  const direct = db.links.get(sqlText(entry.id))?.[0];
  if (direct) return db.identities.get(sqlText(direct.identityid));
  const chain = folderChain(sqlText(entry.folderid), db.folders);
  for (const id of chain.reverse()) {
    const found = db.folderLogins
      .get(id)
      ?.find((row) => sqlText(row.protocol) === protocol);
    if (found) return db.identities.get(sqlText(found.identityid));
  }
  return undefined;
}

const SECRET_FIELDS = {
  password: "password",
  "ssh-key": "key",
  passphrase: "keyPassword",
} as const;

function addLogin(
  db: Database,
  host: ParsedHost,
  identity: SqlRow,
  secrets: Secrets,
  out: ParseOutput,
): void {
  if (sqlText(identity.type) !== "password-only") {
    host.username = sqlText(identity.username);
  }
  let unread = false;
  for (const row of db.credentials.get(sqlText(identity.id)) ?? []) {
    const type = sqlText(row.type);
    if (!Object.hasOwn(SECRET_FIELDS, type)) continue;
    const field = SECRET_FIELDS[type as keyof typeof SECRET_FIELDS];
    if (field !== "password" && host.connectionType !== "ssh") continue;
    const secret = secrets.open(row);
    if (secret === null) unread = true;
    else if (secret) host[field] = secret;
  }
  if (unread) out.warnings!.push({ name: host.name, code: "password" });
}

function addRdpSettings(host: ParsedHost, config: Config): void {
  splitDomain(host);
  if (str(config.rdpSecurity)) host.rdpSecurity = str(config.rdpSecurity);
  const settings: Record<string, string | boolean> = {};
  if (str(config.keyboardLayout)) {
    settings["server-layout"] = str(config.keyboardLayout);
  }
  if (str(config.resizeMethod)) {
    settings["resize-method"] = str(config.resizeMethod);
  }
  if (config.enableAudio === false) settings["disable-audio"] = true;
  if (Object.keys(settings).length) host.guacamoleConfig = settings;
}

function hostOf(
  db: Database,
  entry: SqlRow,
  config: Config,
  type: ConnectionType,
): ParsedHost {
  const address = str(config.ip);
  return {
    name: sqlText(entry.name) || address,
    ip: address,
    port: portOf(config.port, type),
    username: "",
    folder: folderPath(sqlText(entry.folderid), db.folders),
    tags: (db.entryTags.get(sqlText(entry.id)) ?? [])
      .map((row) => sqlText(db.tags.get(sqlText(row.tagid))?.name))
      .filter(Boolean),
    notes: str(config.notes),
    connectionType: type,
  };
}

/** Sets hops once every entry has its index. */
function linkJumps(
  out: ParseOutput,
  jumps: [number, unknown[]][],
  indexOf: Map<string, number>,
): void {
  for (const [index, ids] of jumps) {
    const hops = ids.map((id) => indexOf.get(str(id)));
    if (hops.every((hop): hop is number => hop !== undefined)) {
      out.hosts[index].hops = hops;
    } else {
      out.warnings!.push({ name: out.hosts[index].name, code: "jump" });
    }
  }
}

export function parseNexterm(
  files: ImportFile[],
  password?: string,
): ParseOutput {
  const sql = files.filter((file) => looksLikeNexterm(file.content));
  const db = readDatabase(
    (sql.length ? sql : files).map((file) => file.content).join("\n"),
  );
  const secrets = new Secrets(keyFrom(password));
  const out: ParseOutput = { hosts: [], skipped: [], warnings: [] };
  const indexOf = new Map<string, number>();
  const jumps: [number, unknown[]][] = [];

  for (const entry of db.entries) {
    const kind = sqlText(entry.type);
    const config = settingsOf(db, entry);
    const name = sqlText(entry.name) || str(config.ip) || "?";
    if (kind.startsWith("pve-")) {
      out.skipped.push({ name, code: "proxmox" });
      continue;
    }
    const protocol = str(config.protocol).toLowerCase();
    if (kind !== "server" || !Object.hasOwn(PROTOCOLS, protocol)) {
      out.skipped.push({ name, code: "protocol", detail: protocol || kind });
      continue;
    }
    if (!str(config.ip)) {
      out.skipped.push({ name, code: "noHost" });
      continue;
    }
    const host = hostOf(db, entry, config, PROTOCOLS[protocol]);
    const identity = identityOf(db, entry, str(config.protocol));
    if (identity) addLogin(db, host, identity, secrets, out);
    if (host.connectionType === "rdp") addRdpSettings(host, config);
    const index = out.hosts.push(host) - 1;
    indexOf.set(sqlText(entry.id), index);
    if (Array.isArray(config.jumpHosts) && config.jumpHosts.length) {
      jumps.push([index, config.jumpHosts]);
    }
  }

  linkJumps(out, jumps, indexOf);
  secrets.check();
  if (secrets.locked) {
    out.warnings!.push({ name: "Nexterm", code: "secretKey" });
  }
  return out;
}
