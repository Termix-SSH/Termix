import {
  prepareHostImports,
  remapImportedJumpHosts,
  remapImportedParentHost,
} from "./host-import-order.js";
import { jumpChains } from "./jump-chains.js";
import {
  parseSshConfig,
  proxyColumns,
  sshConfigOptions,
  type SshConfigWarning,
} from "./ssh-config.js";
import { tunnelSettings } from "./port-forwards.js";
import { sshOptionsForWrite } from "../ssh-options.js";
import {
  applyDefaultsAfterHostWrites,
  loadDefaultsContext,
  type DefaultsContext,
  applyHostDefaultsToWrite,
} from "../defaults/index.js";
import {
  keepUsableProtocolCredentials,
  readProtocolAuthPayload,
  writeProtocolAuth,
  type ProtocolAuthPatch,
} from "../protocol-auth/protocol-auth.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { pluginEvents, TOPICS } from "../../plugins/events.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostRepository,
  createCurrentHostResolutionRepository,
  createCurrentHostDefaultsRepository,
} from "../../database/repositories/factory.js";
import {
  canonicalSshAuthType,
  listSshAuthProviders,
  listSshAuthTypeOwners,
} from "../connect/auth-provider-registry.js";
import { followHostWrite } from "../follow-host-write.js";
import { applyPluginHostImportSettings } from "../host-plugin-settings.js";
import {
  asBoolean,
  isValidPort,
  normalizeHostLookFields,
} from "../host-normalizers.js";
import { isNonEmptyString } from "../../utils/values.js";
import { hasHostLocks, hostLock, manualCreateBlockedBy } from "../locks.js";

/** A request the caller got wrong. Routes answer it with a 400. */
export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportError";
  }
}
import { storedCustomFields } from "../../../types/custom-fields.js";

interface ImportResults {
  success: number;
  updated: number;
  skipped: number;
  failed: number;
  errors: string[];
  /** Hosts this call created. */
  createdHostIds: number[];
  /** True when atomic was set and a failure undid the creates. */
  rolledBack?: boolean;
}

interface BulkImportInput {
  hosts: unknown;
  overwrite?: unknown;
  credentials?: unknown;
  /** All or nothing: any failure deletes what this call created. */
  atomic?: boolean;
  /** For core's own imports, which take more than the public 100. */
  maxHosts?: number;
  /** Existing hosts that rows name as a jump host, by the id they use. */
  knownIds?: Map<unknown, number>;
  /** Rows, by exportId, that may have no username. */
  usernameOptional?: Set<unknown>;
  /** False matches existing hosts on address, port and username alone. */
  matchJumps?: boolean;
  /** For files of other apps, which often name a login without its secret. */
  loginOptional?: boolean;
}

/** One host of a file whose hosts jump through each other. */
export interface GraphHost {
  /** A bulk import row without exportId and jumpHosts. */
  row: Record<string, unknown>;
  /** Direct jumps, first hop first, as indexes into the list. */
  hops: number[];
  /** Not in the file itself: an existing host is used when one matches. */
  implied?: boolean;
}

type ShareCredential = {
  alias?: unknown;
  name?: unknown;
  description?: unknown;
  folder?: unknown;
  tags?: unknown;
  authType?: unknown;
  username?: unknown;
  keyType?: unknown;
};

function textValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function tagString(value: unknown): string {
  if (Array.isArray(value)) {
    return value
      .map((tag) => textValue(tag))
      .filter((tag): tag is string => !!tag)
      .join(",");
  }
  return textValue(value) || "";
}

function normalizeCredentialAuthType(value: unknown): "password" | "key" {
  return value === "key" ? "key" : "password";
}

/**
 * Tells status checks and other pollers about hosts an import wrote, the way
 * a single host create or update does.
 */
export function notifyImportedHosts(
  userId: string,
  hostIds: number[],
  createdHostIds: number[],
): void {
  for (const hostId of createdHostIds) {
    pluginEvents.emit(TOPICS.hostCreated, { hostId, userId });
  }
  for (const hostId of hostIds) {
    pluginEvents.emit(TOPICS.hostUpdated, { hostId, userId });
  }
}

export function importedHostUsername(
  connectionType: string,
  authType: unknown,
  username: unknown,
): string | null {
  if (isNonEmptyString(username)) return username;
  if (connectionType !== "ssh" || authType === "credential") return "";
  return null;
}

/**
 * Status check fields from an import row. Exports from before 2.9.0 carried
 * them inside statsConfig.
 */
function importedStatusCheck(raw: Record<string, unknown>): {
  statusCheckEnabled: boolean;
  statusCheckInterval: number | null;
} {
  const legacy =
    raw.statsConfig && typeof raw.statsConfig === "object"
      ? (raw.statsConfig as Record<string, unknown>)
      : {};
  const enabled = raw.statusCheckEnabled ?? legacy.statusCheckEnabled;
  const useGlobal = legacy.useGlobalStatusInterval !== false;
  const interval =
    raw.statusCheckInterval ?? (useGlobal ? null : legacy.statusCheckInterval);
  const seconds = Number(interval);
  return {
    statusCheckEnabled: enabled !== false && legacy.disableTcpPing !== true,
    statusCheckInterval:
      interval != null && Number.isInteger(seconds) && seconds >= 5
        ? seconds
        : null,
  };
}

const BUILTIN_SSH_AUTH_TYPES = [
  "password",
  "key",
  "credential",
  "agent",
  "none",
];

/** Secrets an overwrite keeps when the file leaves them empty. */
function keptSecretFields(authType: unknown): string[] {
  const fields = ["sudoPassword", "socks5Password"];
  if (authType === "password") fields.push("password");
  if (authType === "key") fields.push("key", "keyPassword");
  return fields;
}

/** Core's own types plus every type a plugin registers or declares. */
function listKnownAuthTypes(): Set<string> {
  return new Set([
    ...BUILTIN_SSH_AUTH_TYPES,
    ...listSshAuthProviders().map((provider) => provider.type),
    ...listSshAuthTypeOwners().map((owner) => owner.type),
  ]);
}

function importSummary(results: ImportResults): string {
  return `Import completed: ${results.success} created, ${results.updated} updated, ${results.skipped} skipped, ${results.failed} failed`;
}

export function importResponse(results: ImportResults) {
  return {
    message: importSummary(results),
    success: results.success,
    updated: results.updated,
    skipped: results.skipped,
    failed: results.failed,
    errors: results.errors,
  };
}

/** Why an import row can't be written while a plugin manages hosts, if it can't. */
function importLockError(existingId: number | undefined): string | null {
  if (!hasHostLocks()) return null;
  if (existingId === undefined) {
    const blocked = manualCreateBlockedBy();
    return blocked
      ? `Hosts are managed by ${blocked.pluginName}, so new hosts can't be added`
      : null;
  }
  const lock = hostLock(existingId);
  return lock ? `This host is managed by ${lock.pluginName}` : null;
}

/** Deletes what an atomic import created, newest first. */
async function rollBackCreated(
  userId: string,
  results: ImportResults,
): Promise<void> {
  const repository = createCurrentHostRepository();
  for (const hostId of [...results.createdHostIds].reverse()) {
    await repository.deleteForUser(userId, hostId).catch(() => {});
  }
  results.rolledBack = true;
  results.success = 0;
  results.createdHostIds = [];
}

type ImportEntry = ReturnType<typeof prepareHostImports>[number];
type ImportedHost = ImportEntry["host"];

/** What the rows of one import share. */
interface ImportRun {
  userId: string;
  input: BulkImportInput;
  /** Ids the rows use for a host, to the host's id here. */
  importedIds: Map<unknown, number>;
  credentials: Map<string, number>;
  /** The user's hosts by hostKey. */
  existing: Map<string, number>;
  knownAuthTypes: Set<string>;
  defaults: DefaultsContext;
  results: ImportResults;
}

/**
 * The user's credentials by name, with an empty one made for every name in the
 * file that is not there yet.
 */
async function prepareCredentials(
  userId: string,
  fromFile: unknown,
): Promise<{ byAlias: Map<string, number>; error?: string }> {
  const byAlias = new Map<string, number>();
  const add = (alias: unknown, id: number) => {
    const key = textValue(alias);
    if (key) byAlias.set(key.toLowerCase(), id);
  };
  try {
    const repository = createCurrentCredentialRepository();
    for (const credential of await repository.listDecryptedByUserId(userId)) {
      add(credential.name, credential.id as number);
    }
    if (!Array.isArray(fromFile)) return { byAlias };
    for (const raw of fromFile as ShareCredential[]) {
      const alias = textValue(raw.alias);
      const name = textValue(raw.name) || alias;
      if (!alias || !name) continue;
      const existingId = byAlias.get(name.toLowerCase());
      if (existingId) {
        add(alias, existingId);
        continue;
      }
      const now = new Date().toISOString();
      const created = await repository.createEncryptedForUser(userId, {
        userId,
        name,
        description:
          textValue(raw.description) ||
          "Imported placeholder. Add the secret before connecting.",
        folder: textValue(raw.folder),
        tags: tagString(raw.tags),
        authType: normalizeCredentialAuthType(raw.authType),
        username: textValue(raw.username),
        password: null,
        key: null,
        privateKey: null,
        publicKey: null,
        keyPassword: null,
        keyType: textValue(raw.keyType),
        detectedKeyType: null,
        usageCount: 0,
        lastUsed: null,
        createdAt: now,
        updatedAt: now,
      });
      add(alias, created.id as number);
      add(name, created.id as number);
    }
    return { byAlias };
  } catch (error) {
    return {
      byAlias,
      error: `Credential placeholders: ${getErrorMessage(error, "failed to prepare credential aliases")}`,
    };
  }
}

/**
 * Two hosts can share ip, port and username and still be different hosts when
 * the jump host in front of them differs, so the chain is part of the match.
 */
function hostKey(
  host: { ip?: string; port?: number; username?: string },
  jumps: unknown,
  matchJumps = true,
): string {
  let chain = "";
  if (matchJumps) {
    try {
      const list = typeof jumps === "string" ? JSON.parse(jumps) : jumps;
      if (Array.isArray(list)) {
        chain = list.map((j: { hostId?: number }) => j?.hostId ?? "").join(">");
      }
    } catch {
      // A chain that can't be read is no chain.
    }
  }
  return `${host.ip}:${host.port}:${host.username || ""}:${chain}`;
}

/**
 * Whether a saved login is the one a file was written from. The file may come
 * from another server, where the same number or name is something else.
 */
function isSameLogin(
  saved: Record<string, unknown>,
  inFile: { key?: unknown; password?: unknown },
): boolean {
  if (isNonEmptyString(inFile.key)) {
    return inFile.key === saved.key || inFile.key === saved.privateKey;
  }
  return (
    !isNonEmptyString(inFile.password) ||
    !saved.password ||
    inFile.password === saved.password
  );
}

/**
 * The protocol logins of a row, linked to the user's saved logins of the same
 * name. One that is not there keeps the name and password the file has.
 */
async function linkProtocolLogins(
  run: ImportRun,
  patch: ProtocolAuthPatch,
): Promise<ProtocolAuthPatch> {
  const linked: ProtocolAuthPatch = new Map();
  for (const [protocol, input] of patch) {
    const alias = textValue(input?.credentialAlias);
    if (!input || !alias) {
      linked.set(protocol, input);
      continue;
    }
    const { password, ...login } = input;
    const id = run.credentials.get(alias.toLowerCase());
    const saved = id
      ? await createCurrentCredentialRepository().findDecryptedByIdForUser(
          run.userId,
          id,
        )
      : null;
    linked.set(
      protocol,
      saved && isSameLogin(saved, { password })
        ? { ...login, credentialId: id }
        : { ...login, password, authType: "direct", credentialId: null },
    );
  }
  return keepUsableProtocolCredentials(linked, run.userId);
}

/**
 * Whether the row brings a login. A credential that is not the user's is not
 * one, so the row falls back to its own key or password.
 */
async function readLogin(run: ImportRun, host: ImportedHost): Promise<boolean> {
  if (host.authType === "credential") {
    // The host is refused without one, the same as in the host editor.
    if (!host.credentialId && !host.credentialAlias) {
      throw new Error("credentialId required for credential authentication");
    }
    const found = host.credentialId
      ? await createCurrentCredentialRepository().findDecryptedByIdForUser(
          run.userId,
          host.credentialId,
        )
      : null;
    if (found && isSameLogin(found, host)) return true;
    host.credentialId = undefined;
    host.authType = isNonEmptyString(host.key) ? "key" : "password";
    return isNonEmptyString(host.key) || isNonEmptyString(host.password);
  }
  if (!run.input.loginOptional) return host.authType !== undefined;
  return isNonEmptyString(host.key) || isNonEmptyString(host.password);
}

/** A file without these leaves an overwritten host's own alone. */
function fieldsInFile({ customFields, careful }: ImportedHost) {
  return {
    ...(customFields === undefined
      ? {}
      : { customFields: storedCustomFields(customFields) }),
    ...(careful === undefined ? {} : { careful: asBoolean(careful) }),
  };
}

const LOGIN_COLUMNS = [
  "authType",
  "credentialId",
  "password",
  "key",
  "keyPassword",
  "keyType",
];

/** Columns that are read from fields with another name. */
const COLUMN_FIELDS: Record<string, string[]> = {
  sshOptions: ["sshOptions", "terminalConfig"],
  statusCheckEnabled: ["statusCheckEnabled", "statsConfig"],
  statusCheckInterval: ["statusCheckInterval", "statsConfig"],
  name: ["name", "label"],
  folder: ["folder", "group", "parentHostId"],
};
const ALWAYS_WRITTEN = new Set([
  "userId",
  "connectionType",
  "ip",
  "port",
  "username",
  "updatedAt",
]);

/** What an overwritten host keeps: whatever the file says nothing about. */
function keepUnmentioned(
  columns: Record<string, unknown>,
  sent: Record<string, unknown>,
  hasLogin: boolean,
): void {
  for (const column of Object.keys(columns)) {
    if (ALWAYS_WRITTEN.has(column)) continue;
    if (LOGIN_COLUMNS.includes(column)) {
      if (!hasLogin) delete columns[column];
      continue;
    }
    const fields = COLUMN_FIELDS[column] ?? [column];
    if (fields.every((field) => sent[field] === undefined)) {
      delete columns[column];
    }
  }
}

function importedLogin(host: ImportedHost, isSsh: boolean) {
  const withKey = isSsh && host.authType === "key";
  const withPassword = !isSsh || host.authType === "password";
  return {
    authType: isSsh
      ? canonicalSshAuthType(host.authType || "password")
      : "password",
    credentialId:
      isSsh && host.authType === "credential" ? host.credentialId : null,
    password: (withPassword && host.password) || null,
    key: (withKey && host.key) || null,
    keyPassword: (withKey && host.keyPassword) || null,
    keyType: withKey ? host.keyType || "auto" : null,
  };
}

const jsonOrNull = (value: unknown) => (value ? JSON.stringify(value) : null);

function importedProxy(host: ImportedHost) {
  return {
    useSocks5: host.useSocks5 ? 1 : 0,
    socks5Host: host.socks5Host || null,
    socks5Port: host.socks5Port || null,
    socks5Username: host.socks5Username || null,
    socks5Password: host.socks5Password || null,
    socks5ProxyChain: jsonOrNull(host.socks5ProxyChain),
    portKnockSequence: jsonOrNull(host.portKnockSequence),
  };
}

/** The ssh_data columns of an import row, without its defaults. */
function importedColumns(
  userId: string,
  host: ImportedHost,
  username: string,
  jumpHosts: { hostId: number }[] | null,
  parentHostId: number | null | undefined,
): Record<string, unknown> {
  const connectionType = host.connectionType || "ssh";
  const isSsh = connectionType === "ssh";
  return {
    userId,
    connectionType,
    name: host.name || `${username}@${host.ip}`,
    // Nested under a parent or in a folder, never both.
    folder: parentHostId ? null : host.folder || "Default",
    ...(parentHostId === undefined ? {} : { parentHostId }),
    tags: Array.isArray(host.tags) ? host.tags.join(",") : "",
    ip: host.ip,
    port: host.port,
    username,
    pin: host.pin || false,
    sudoPassword: host.sudoPassword || null,
    jumpHosts: jsonOrNull(jumpHosts),
    ...importedStatusCheck(host as Record<string, unknown>),
    // A 2.8 export carries these inside terminalConfig.
    sshOptions:
      sshOptionsForWrite({
        sshOptions: host.sshOptions,
        terminalConfig: host.terminalConfig,
      }) ?? null,
    forceKeyboardInteractive: host.forceKeyboardInteractive ? "true" : "false",
    notes: host.notes || null,
    ...fieldsInFile(host),
    ...normalizeHostLookFields(host as Record<string, unknown>),
    ...importedProxy(host),
    overrideCredentialUsername: host.overrideCredentialUsername ? 1 : 0,
    enableSsh: host.enableSsh ?? isSsh,
    ...(!isSsh && isValidPort(host.sshPort) ? { sshPort: host.sshPort } : {}),
    ...importedLogin(host, isSsh),
    updatedAt: new Date().toISOString(),
  };
}

/** Fills a host's inherited keys, and saves it as new or over the one here. */
async function saveImported(
  run: ImportRun,
  existingId: number | undefined,
  columns: Record<string, unknown>,
  body: Record<string, unknown>,
): Promise<{ id: number; from?: string | null }> {
  const { userId, defaults } = run;
  const [stored] =
    existingId === undefined
      ? []
      : await createCurrentHostDefaultsRepository().listHosts({
          hostIds: [existingId],
        });
  columns.defaultOverrides = JSON.stringify(
    await applyHostDefaultsToWrite({
      ownerId: userId,
      hostId: existingId ?? null,
      columns,
      body,
      stored,
      context: defaults,
    }),
  );
  const repository = createCurrentHostRepository();
  if (existingId === undefined) {
    columns.createdAt = new Date().toISOString();
    const { id } = await repository.createEncryptedForUser(userId, columns);
    defaults.placement.set(id, {
      folder: (columns.folder as string | null) ?? null,
      parentHostId: (columns.parentHostId as number | null) ?? null,
    });
    return { id };
  }
  // An empty secret in the file keeps the one already saved.
  for (const field of keptSecretFields(columns.authType)) {
    if (!columns[field]) delete columns[field];
  }
  if (!(await repository.updateEncryptedForUser(userId, existingId, columns))) {
    throw new Error("Host no longer exists");
  }
  return { id: existingId, from: stored?.folder };
}

/** What a row needs before anything is looked up. Returns its username. */
function checkRow(run: ImportRun, { host, exportId }: ImportEntry): string {
  const connectionType = host.connectionType || "ssh";
  const { authType, credentialAlias } = host;
  // An export names its credential by alias; the id in it belongs to the
  // server it came from.
  if (
    connectionType === "ssh" &&
    authType === "credential" &&
    credentialAlias
  ) {
    host.credentialId = run.credentials.get(credentialAlias.toLowerCase());
  }
  if (!isNonEmptyString(host.ip) || !isValidPort(host.port)) {
    throw new Error("Missing required fields (ip, port)");
  }
  const username =
    importedHostUsername(connectionType, authType, host.username) ??
    (run.input.usernameOptional?.has(exportId) ? "" : null);
  if (username === null) {
    throw new Error("Username required for SSH connections");
  }
  return username;
}

/**
 * Imports one row and returns the host it wrote, null when it left one alone.
 * Throws with the reason when the row can't be used.
 */
async function importRow(
  run: ImportRun,
  entry: ImportEntry,
): Promise<number | null> {
  const { host, exportId, index } = entry;
  const { userId, input, importedIds, results } = run;
  const connectionType = host.connectionType || "ssh";
  const isSsh = connectionType === "ssh";
  const username = checkRow(run, entry);

  // Remap first: the key compares database ids.
  const jumpHosts = remapImportedJumpHosts(host.jumpHosts, importedIds);
  const existingId = run.existing.get(
    hostKey(host, jumpHosts, input.matchJumps),
  );
  if (existingId !== undefined && !input.overwrite) {
    // Hosts that jump through this one resolve to the kept host.
    if (exportId !== undefined) importedIds.set(exportId, existingId);
    results.skipped++;
    return null;
  }
  const locked = importLockError(existingId);
  if (locked) throw new Error(locked);

  if (isSsh && host.authType && !run.knownAuthTypes.has(host.authType)) {
    throw new Error(
      `Invalid authType. Must be one of ${[...run.knownAuthTypes].join(", ")}`,
    );
  }
  const asked = host.authType;
  const hasLogin = !isSsh || (await readLogin(run, host));

  const body = host as Record<string, unknown>;
  const columns = importedColumns(
    userId,
    host,
    username,
    jumpHosts,
    remapImportedParentHost(host.parentHostId, importedIds),
  );
  if (existingId !== undefined) keepUnmentioned(columns, entry.sent, hasLogin);
  const { id, from } = await saveImported(run, existingId, columns, body);
  if (asked === "credential" && !hasLogin && existingId === undefined) {
    results.errors.push(
      `Host ${index + 1}: its saved login is not one of yours, so it has none yet`,
    );
  }
  // Counted right away: a failure below leaves the host there, to jump through
  // or to roll back.
  if (exportId !== undefined) importedIds.set(exportId, id);
  if (existingId === undefined) {
    results.success++;
    results.createdHostIds.push(id);
  } else {
    results.updated++;
  }

  const protocolAuth = readProtocolAuthPayload(body);
  if (protocolAuth) {
    await writeProtocolAuth(
      userId,
      id,
      await linkProtocolLogins(run, protocolAuth),
      { isOwner: true },
    );
  }
  // Every enabled plugin that declares host-scope settings and registered a
  // hostImportNormalizer validates and writes its own fields here, so this
  // does not need to know which plugins exist. See host-plugin-settings.ts.
  await applyPluginHostImportSettings(id, body, userId);
  await followHostWrite(userId, id, columns.folder as string | null, {
    isNew: existingId === undefined,
    from,
  });
  return id;
}

/**
 * The Termix JSON import: shared by POST /host/bulk-import and
 * ctx.hosts.importMany.
 */
export async function runBulkImport(
  userId: string,
  input: BulkImportInput,
): Promise<ImportResults> {
  const { hosts } = input;
  if (input.atomic && input.overwrite) {
    throw new ImportError("An atomic import cannot overwrite existing hosts");
  }
  if (!Array.isArray(hosts) || hosts.length === 0) {
    throw new ImportError("Hosts array is required and must not be empty");
  }
  const maxHosts = input.maxHosts ?? 100;
  if (hosts.length > maxHosts) {
    throw new ImportError(`Maximum ${maxHosts} hosts allowed per import`);
  }
  let entries: ImportEntry[];
  try {
    entries = prepareHostImports(hosts, input.knownIds);
  } catch (error) {
    throw new ImportError(getErrorMessage(error));
  }

  const results: ImportResults = {
    success: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
    errors: [],
    createdHostIds: [],
  };
  const credentials = await prepareCredentials(userId, input.credentials);
  if (credentials.error) results.errors.push(credentials.error);
  const owned =
    await createCurrentHostResolutionRepository().findHostsByUserId(userId);
  const run: ImportRun = {
    userId,
    input,
    importedIds: new Map(input.knownIds),
    credentials: credentials.byAlias,
    existing: new Map(
      owned.map((host) => [
        hostKey(host, host.jumpHosts, input.matchJumps),
        host.id as number,
      ]),
    ),
    knownAuthTypes: listKnownAuthTypes(),
    defaults: await loadDefaultsContext(userId),
    results,
  };

  const writtenHostIds: number[] = [];
  for (const entry of entries) {
    try {
      const written = await importRow(run, entry);
      if (written !== null) writtenHostIds.push(written);
    } catch (error) {
      results.failed++;
      results.errors.push(`Host ${entry.index + 1}: ${getErrorMessage(error)}`);
    }
  }

  if (input.atomic && results.failed > 0) {
    await rollBackCreated(userId, results);
    return results;
  }
  await applyDefaultsAfterHostWrites(writtenHostIds);
  notifyImportedHosts(userId, writtenHostIds, results.createdHostIds);
  return results;
}

/**
 * The implied hosts of a file that the user already has, matched by name or by
 * address, port and username.
 */
export async function matchImpliedHosts(
  userId: string,
  hosts: GraphHost[],
): Promise<Map<number, { id: number; name: string }>> {
  const matches = new Map<number, { id: number; name: string }>();
  if (!hosts.some((host) => host.implied)) return matches;
  const owned =
    await createCurrentHostResolutionRepository().findHostsByUserId(userId);
  const lower = (value: unknown) => String(value ?? "").toLowerCase();
  hosts.forEach(({ row, implied }, index) => {
    if (!implied) return;
    const found =
      owned.find((host) => lower(host.name) === lower(row.name)) ??
      owned.find(
        (host) =>
          lower(host.ip) === lower(row.ip) &&
          Number(host.port) === Number(row.port) &&
          (!row.username || host.username === row.username),
      );
    if (found) {
      matches.set(index, {
        id: found.id as number,
        name: String(found.name || found.ip),
      });
    }
  });
  return matches;
}

/**
 * Imports hosts that jump through each other. Errors name the host instead of
 * its row number.
 */
export async function runGraphImport(
  userId: string,
  input: {
    hosts: GraphHost[];
    overwrite?: unknown;
    atomic?: boolean;
    /** Every row may lack a username, not only the implied ones. */
    anyUsernameOptional?: boolean;
    matchJumps?: boolean;
  },
): Promise<ImportResults> {
  const { hosts } = input;
  const { chains, cycles } = jumpChains(hosts.map((host) => host.hops));
  const existing = await matchImpliedHosts(userId, hosts);
  const nameOf = (index: number) =>
    String(hosts[index]?.row.name || hosts[index]?.row.ip);

  const sent = hosts.map((_, i) => i).filter((i) => !existing.has(i));
  const results = await runBulkImport(userId, {
    hosts: sent.map((i) => ({
      ...hosts[i].row,
      exportId: i + 1,
      jumpHosts: chains[i].length
        ? chains[i].map((hop) => ({ hostId: hop + 1 }))
        : null,
    })),
    overwrite: input.overwrite,
    atomic: input.atomic,
    matchJumps: input.matchJumps,
    maxHosts: hosts.length,
    loginOptional: true,
    knownIds: new Map(
      [...existing].map(([index, host]) => [index + 1, host.id]),
    ),
    usernameOptional: new Set(
      sent
        .filter((i) => input.anyUsernameOptional || hosts[i].implied)
        .map((i) => i + 1),
    ),
  });

  results.errors = results.errors.map((message) =>
    message
      .replace(
        /^Host (\d+):/,
        (_, n) => `Host "${nameOf(sent[Number(n) - 1])}":`,
      )
      .replace(
        /Jump host (\d+) failed/,
        (_, n) => `Jump host "${nameOf(Number(n) - 1)}" failed`,
      ),
  );
  for (const index of cycles) {
    results.errors.push(
      `Host "${nameOf(index)}": jump host cycle in this file; imported without a jump host`,
    );
  }
  return results;
}

function sshConfigWarning(warning: SshConfigWarning): string {
  switch (warning.code) {
    case "proxyCommand":
    case "proxyJump":
      return `Host "${warning.name}": imported without a jump host, "${warning.detail}" could not be turned into one`;
    case "match":
      return `"${warning.name}" was not applied`;
    case "include":
      return `Include "${warning.name}" was not read`;
    case "noHostName":
      return `Host "${warning.name}": not imported, it has no HostName`;
  }
}

/** The OpenSSH config import, shared by the route and ctx.hosts. */
export async function runSshConfigImport(
  userId: string,
  input: { content?: unknown; overwrite?: unknown; atomic?: boolean },
): Promise<ImportResults> {
  const { content, overwrite } = input;
  if (input.atomic && overwrite) {
    throw new ImportError("An atomic import cannot overwrite existing hosts");
  }

  if (!isNonEmptyString(content)) {
    throw new ImportError("content is required and must be a non-empty string");
  }

  const { hosts, warnings } = parseSshConfig(content);

  if (hosts.length === 0) {
    throw new ImportError("No valid Host entries found in the SSH config file");
  }

  if (hosts.length > 100) {
    throw new ImportError("Maximum 100 hosts allowed per import");
  }

  const results = await runGraphImport(userId, {
    hosts: hosts.map((host) => ({
      hops: host.hops,
      implied: host.implied,
      row: {
        name: host.name,
        ip: host.hostname,
        port: host.port ?? 22,
        username: host.user ?? "",
        authType: host.identityFile ? "key" : "none",
        connectionType: "ssh",
        enableSsh: true,
        ...sshConfigOptions(host),
        ...(host.proxy ? proxyColumns(host.proxy) : {}),
        ...(host.forwards
          ? { pluginSettings: { tunnels: tunnelSettings(host.forwards) } }
          : {}),
      },
    })),
    overwrite,
    atomic: input.atomic,
    anyUsernameOptional: true,
    matchJumps: false,
  });
  results.errors.push(...warnings.map(sshConfigWarning));
  return results;
}
