/**
 * How a host write decides which core keys the host sets itself.
 *
 * - A write that carries `defaultOverrides` says so outright (the host
 *   editor). Values it sends for inherited keys are replaced by what
 *   resolves.
 * - An update without one (an API client, Termix-Mobile) keeps what was
 *   overridden, and a key whose value changed becomes overridden.
 * - A create without one (import, quick connect, enroll) inherits every key
 *   whose value matches what resolves, or that it left out.
 *
 * An SSH host whose stored columns hold two ports (a host from before 2.3,
 * an import) dials `port`. Its write keeps that port as its own, so a default
 * can never replace it, and stores it in both columns.
 *
 * Plugin namespaces are not in the host body. They keep their state here and
 * are classified or rewritten by the materialize pass that follows the write.
 */

import type { HostRow } from "../../database/repositories/host-defaults-repository.js";
import {
  CORE_NAMESPACE,
  defaultValuesEqual,
  parseDefaultOverrides,
  type DefaultOverrides,
} from "../../../types/host-defaults.js";
import { coreCatalogEntries } from "./catalog.js";
import {
  hasSshPortMismatch,
  readCoreDefault,
  writeCoreDefault,
} from "./core-columns.js";
import { agentAskForWrite, parseSshOptions } from "../ssh-options.js";
import {
  loadDefaultsIndex,
  levelsForHost,
  type DefaultsIndex,
} from "./levels.js";
import { loadPlacement, resolveForHost } from "./materialize.js";
import {
  effectiveFolderPath,
  isOwnValue,
  type HostPlacement,
} from "./resolve.js";

/** What every write of one owner's hosts reads. A batch loads it once. */
export interface DefaultsContext {
  index: DefaultsIndex;
  /** Kept up to date by whoever writes hosts in the batch. */
  placement: Map<number, HostPlacement>;
}

export async function loadDefaultsContext(
  ownerId: string,
): Promise<DefaultsContext> {
  return {
    placement: await loadPlacement([ownerId]),
    index: await loadDefaultsIndex([ownerId]),
  };
}

interface HostDefaultsWrite {
  /** The host's owner, whose defaults apply. */
  ownerId: string;
  /** Null on create. */
  hostId: number | null;
  /** The column object the route is about to write. Changed in place. */
  columns: Record<string, unknown>;
  /** The request body as sent. */
  body: Record<string, unknown>;
  /** The row before an update. */
  stored?: HostRow | null;
  /** Core keys this caller may not change, which keep their state. */
  lockedKeys?: string[];
  /** From a batch of writes for this owner. Loaded when left out. */
  context?: DefaultsContext;
}

/** Body fields each core key is read from, to tell a left-out key on create. */
const BODY_FIELDS: Record<string, string[]> = {
  username: ["username"],
  sshPort: ["sshPort", "port"],
  auth: ["authType", "authMethod", "credentialId"],
  forceKeyboardInteractive: ["forceKeyboardInteractive"],
  keepaliveInterval: ["sshOptions", "terminalConfig"],
  keepaliveCountMax: ["sshOptions", "terminalConfig"],
  allowLegacyAlgorithms: ["sshOptions", "terminalConfig"],
  agentForwarding: ["sshOptions", "terminalConfig"],
  environmentVariables: ["sshOptions", "terminalConfig"],
  socks5: ["useSocks5"],
  jumpHosts: ["jumpHosts"],
  portKnockSequence: ["portKnockSequence"],
  statusCheckEnabled: ["statusCheckEnabled"],
  statusCheckInterval: ["statusCheckInterval"],
};

export function leftOutOfBody(
  body: Record<string, unknown>,
  key: string,
): boolean {
  const fields = BODY_FIELDS[key] ?? [key];
  return fields.every((field) => body[field] === undefined);
}

/**
 * Gives an SSH write one port in both columns. `port` is the one dialed, so it
 * wins; a `sshPort` alone (a plugin) moves it, unless it only echoes the stale
 * value of a stored mismatch.
 */
function alignSshPorts(
  columns: Record<string, unknown>,
  stored?: HostRow | null,
): void {
  const before = (stored ?? {}) as Record<string, unknown>;
  const type = columns.connectionType ?? before.connectionType ?? "ssh";
  if (type !== "ssh") return;
  const given = (value: unknown) => value !== undefined && value !== null;
  const mismatched = !!stored && hasSshPortMismatch(before);

  if (given(columns.port)) {
    columns.sshPort = columns.port;
    return;
  }
  if (given(columns.sshPort)) {
    const echo =
      mismatched && Number(columns.sshPort) === Number(before.sshPort);
    if (!echo) {
      columns.port = columns.sshPort;
      return;
    }
  }
  if (stored && (before.connectionType ?? "ssh") !== "ssh") {
    if (given(before.sshPort)) {
      columns.port = before.sshPort;
      columns.sshPort = before.sshPort;
    }
    return;
  }
  if (mismatched) columns.sshPort = before.port;
}

type CoreEntry = ReturnType<typeof coreCatalogEntries>[number];

type Columns = Record<string, unknown>;

/** Where the host sits once this is written, in the owner's tree. */
function placeHost(
  placement: Map<number, HostPlacement>,
  id: number,
  columns: Columns,
  stored: HostRow | null | undefined,
): void {
  const { folder = stored?.folder ?? null } = columns;
  const { parentHostId = stored?.parentHostId ?? null } = columns;
  placement.set(id, { folder, parentHostId } as HostPlacement);
}

/** What decides whether the host sets a key itself. */
interface KeyState {
  write: HostDefaultsWrite;
  /** Core keys the request says are the host's own. */
  sent: string[] | undefined;
  /** Core keys that were its own before. */
  before: string[] | undefined;
  /** An SSH host that keeps its own port, see the top of this file. */
  keepSshPort: boolean;
}

function isOwnKey(
  { write, sent, before, keepSshPort }: KeyState,
  info: CoreEntry,
  resolved: ReturnType<typeof resolveForHost>,
): boolean {
  const { key } = info;
  const { body, columns, stored } = write;
  if (key === "sshPort" && keepSshPort) return true;
  const storedColumns = (stored ?? {}) as Columns;
  const previous = () => readCoreDefault(key, storedColumns);
  // Desktop and phone apps from before 27.1 send overrides without it.
  if (key === "careful" && stored && leftOutOfBody(body, key)) {
    return before?.includes(key) ?? isOwnValue(info, previous(), resolved);
  }
  if (sent) return sent.includes(key);
  // A partial write (a plugin's ctx.hosts.update) leaves the rest as stored.
  const incoming = readCoreDefault(key, { ...storedColumns, ...columns });
  if (stored && before) {
    return (
      before.includes(key) ||
      !defaultValuesEqual(info.normalize(incoming), info.normalize(previous()))
    );
  }
  if (!stored && leftOutOfBody(body, key)) return false;
  return isOwnValue(info, incoming, resolved);
}

/** What the host sets itself, with what the request says about plugins. */
function mergeOverrides(
  before: DefaultOverrides | null,
  sent: DefaultOverrides | null,
  coreKeys: string[],
): DefaultOverrides {
  return { ...before, ...sent, [CORE_NAMESPACE]: coreKeys.sort() };
}

/**
 * Fills inherited core keys into `columns` and returns the host's overrides.
 * The caller stores them as `defaultOverrides`.
 */
export async function applyHostDefaultsToWrite(
  write: HostDefaultsWrite,
): Promise<DefaultOverrides> {
  const { ownerId, hostId, columns, body, stored } = write;
  const sent = parseDefaultOverrides(body.defaultOverrides);
  const before = parseDefaultOverrides(stored?.defaultOverrides);
  const locked = new Set(write.lockedKeys ?? []);

  const { index, placement } =
    write.context ?? (await loadDefaultsContext(ownerId));
  const self = hostId ?? -1;
  placeHost(placement, self, columns, stored);
  const levels = levelsForHost(
    index,
    ownerId,
    effectiveFolderPath(self, placement),
  );

  const storedColumns = (stored ?? {}) as Columns;
  const type = columns.connectionType ?? storedColumns.connectionType ?? "ssh";
  const state: KeyState = {
    write,
    sent: sent?.[CORE_NAMESPACE],
    before: before?.[CORE_NAMESPACE],
    // Read before the columns are aligned, which hides the mismatch.
    keepSshPort:
      !!stored && hasSshPortMismatch(storedColumns) && type === "ssh",
  };
  alignSshPorts(columns, stored);
  const agentAsk = agentAskForWrite(
    columns.sshOptions,
    storedColumns.sshOptions,
  );

  const overridden: string[] = [];
  for (const info of coreCatalogEntries()) {
    const { key } = info;
    if (locked.has(key)) {
      if (state.before?.includes(key) ?? true) overridden.push(key);
      continue;
    }
    const resolved = resolveForHost(info, levels, hostId);
    if (isOwnKey(state, info, resolved)) overridden.push(key);
    else if (resolved) {
      const row = { ...storedColumns, ...columns };
      Object.assign(
        columns,
        writeCoreDefault(key, resolved.value, row, storedColumns.sshOptions),
      );
    }
  }

  const options = parseSshOptions(columns.sshOptions);
  if (options.agentForwarding && options.agentAsk !== agentAsk)
    columns.sshOptions = JSON.stringify({ ...options, agentAsk });
  return mergeOverrides(before, sent, overridden);
}
