/**
 * Whether a plugin an older Termix ran was really used, from what it left in
 * the database and the data folder. Generous on purpose: anything that might
 * be someone's data or setup counts, so nothing anyone relied on stays off.
 */

import { isDeepStrictEqual } from "node:util";
import {
  SELF_WRITTEN_FILES,
  SELF_WRITTEN_KV,
  SELF_WRITTEN_ROWS,
} from "./self-written.js";

/** The parts of an old manifest (plugins.manifest_json) this reads. */
export interface OldManifest {
  id?: string;
  name?: string;
  dependencies?: Record<string, string>;
  env?: Array<{ name?: unknown }>;
  capabilities?: string[];
  contributes?: {
    settings?: {
      admin?: Array<{ key?: string; default?: unknown }>;
      user?: Array<{ key?: string; default?: unknown }>;
      host?: { fields?: Array<{ key?: string; default?: unknown }> };
    };
    auth?: {
      loginMethods?: string[];
      secondFactors?: string[];
      sshAuthTypes?: string[];
      secretSchemes?: string[];
      keyboardInteractive?: string[];
    };
  };
}

type UsageKind =
  | "table"
  | "setting"
  | "secret"
  | "kv"
  | "hosts"
  | "files"
  | "env"
  | "dependency";

export interface UsageReason {
  kind: UsageKind;
  /** A table, key, file, variable or plugin id. */
  detail: string;
}

export interface OldPluginFacts {
  id: string;
  manifest: OldManifest;
  /** Its p_ tables. userRows counts rows a person made, for seeded tables. */
  tables: Array<{
    name: string;
    rows: number | null;
    userRows?: number | null;
  }>;
  settings: Array<{
    scope: string;
    key: string;
    value: string | null;
    encrypted: boolean;
  }>;
  kv: Array<{ key: string; value: string }>;
  /** Paths inside its plugin-data folder. */
  files: string[];
  /** auth_type values hosts and credentials use. */
  hostAuthTypes: ReadonlySet<string>;
  /** Plugin ids some host overrides a default for. */
  hostOverrides: ReadonlySet<string>;
  env: NodeJS.ProcessEnv;
}

function parseValue(value: string | null): unknown {
  if (value === null) return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

const isEmpty = (value: unknown) =>
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0) ||
  (typeof value === "object" &&
    value !== null &&
    Object.keys(value).length === 0);

const listOf = <T>(value: T[] | undefined): T[] =>
  Array.isArray(value) ? value : [];

function settingDefaults(manifest: OldManifest): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const settings = manifest.contributes?.settings;
  const add = (
    scope: string,
    fields: Array<{ key?: string; default?: unknown }> | undefined,
  ) => {
    for (const field of listOf(fields)) {
      if (typeof field?.key === "string")
        out.set(`${scope}:${field.key}`, field.default);
    }
  };
  add("admin", settings?.admin);
  add("user", settings?.user);
  add("host", settings?.host?.fields);
  return out;
}

function usedTables(facts: OldPluginFacts): string[] {
  return facts.tables
    .filter(({ name, rows, userRows }) => {
      const seeded = SELF_WRITTEN_ROWS[name];
      // Null means it could not be counted.
      const count = rows ?? 1;
      return seeded ? (userRows ?? 0) > 0 || count !== seeded.rows : count > 0;
    })
    .map(({ name }) => name);
}

function usedSettings(facts: OldPluginFacts): UsageReason[] {
  const defaults = settingDefaults(facts.manifest);
  const reasons: UsageReason[] = [];
  for (const row of facts.settings) {
    if (row.scope === "secret") {
      reasons.push({ kind: "secret", detail: row.key });
      continue;
    }
    const field = `${row.scope}:${row.key}`;
    const value = parseValue(row.value);
    const changed =
      row.encrypted ||
      !defaults.has(field) ||
      !isDeepStrictEqual(value, defaults.get(field));
    if (changed && !(defaults.get(field) === undefined && isEmpty(value)))
      reasons.push({ kind: "setting", detail: field });
  }
  return reasons;
}

function usedKv(facts: OldPluginFacts): string[] {
  const noise = SELF_WRITTEN_KV[facts.id] ?? [];
  return facts.kv
    .filter(
      ({ key, value }) =>
        !noise.some((pattern) => pattern.test(key)) &&
        !isEmpty(parseValue(value)),
    )
    .map(({ key }) => key);
}

function usedByHosts(facts: OldPluginFacts): string[] {
  const types = listOf(facts.manifest.contributes?.auth?.sshAuthTypes);
  return [
    ...types.filter((type) => facts.hostAuthTypes.has(type)),
    ...(facts.hostOverrides.has(facts.id) ? ["defaults"] : []),
  ];
}

function usedFile(facts: OldPluginFacts): string[] {
  const noise = SELF_WRITTEN_FILES[facts.id] ?? [];
  return facts.files
    .filter((file) => !noise.some((pattern) => pattern.test(file)))
    .slice(0, 1);
}

function usedEnv(facts: OldPluginFacts): string[] {
  return listOf(facts.manifest.env)
    .map((variable) =>
      typeof variable?.name === "string" ? variable.name : "",
    )
    .filter((name) => name && facts.env[name]?.trim());
}

/** Why a plugin counts as used. Empty means unused. */
export function usageReasons(facts: OldPluginFacts): UsageReason[] {
  const as = (kind: UsageKind, details: string[]) =>
    details.map((detail) => ({ kind, detail }));
  return [
    ...as("table", usedTables(facts)),
    ...usedSettings(facts),
    ...as("kv", usedKv(facts)),
    ...as("hosts", usedByHosts(facts)),
    ...as("files", usedFile(facts)),
    ...as("env", usedEnv(facts)),
  ];
}

/**
 * Adds every plugin a used one depends on, so it can start. Returns the
 * reasons for all plugins, used or not.
 */
export function withDependencies(
  reasons: Map<string, UsageReason[]>,
  manifests: Map<string, OldManifest>,
): Map<string, UsageReason[]> {
  const out = new Map<string, UsageReason[]>(
    [...reasons].map(([id, list]) => [id, [...list]]),
  );
  const queue = [...out]
    .filter(([, list]) => list.length > 0)
    .map(([id]) => id);
  while (queue.length > 0) {
    const id = queue.shift() as string;
    for (const dependency of Object.keys(
      manifests.get(id)?.dependencies ?? {},
    )) {
      const list = out.get(dependency);
      if (!list) continue;
      const wasUsed = list.length > 0;
      if (!list.some((r) => r.kind === "dependency" && r.detail === id))
        list.push({ kind: "dependency", detail: id });
      if (!wasUsed) queue.push(dependency);
    }
  }
  return out;
}

/** A login, secret or access plugin: these come back first. */
export function restoreGroup(manifest: OldManifest): number {
  const auth = manifest.contributes?.auth;
  if ((auth?.loginMethods ?? []).length > 0) return 0;
  const capabilities = Array.isArray(manifest.capabilities)
    ? manifest.capabilities
    : [];
  if (
    (auth?.secondFactors ?? []).length > 0 ||
    (auth?.sshAuthTypes ?? []).length > 0 ||
    (auth?.secretSchemes ?? []).length > 0 ||
    (auth?.keyboardInteractive ?? []).length > 0 ||
    capabilities.some((c) =>
      ["auth:policy", "hosts:lock", "users:write"].includes(c),
    )
  )
    return 1;
  return 2;
}

/** Login plugins first, then access ones, each after what it depends on. */
export function restoreOrder(
  ids: string[],
  manifests: Map<string, OldManifest>,
): string[] {
  const pending = [...ids].sort(
    (a, b) =>
      restoreGroup(manifests.get(a) ?? {}) -
        restoreGroup(manifests.get(b) ?? {}) || a.localeCompare(b),
  );
  const wanted = new Set(pending);
  const out: string[] = [];
  const placed = new Set<string>();
  const place = (id: string, path: Set<string>) => {
    if (placed.has(id) || path.has(id)) return;
    path.add(id);
    for (const dependency of Object.keys(
      manifests.get(id)?.dependencies ?? {},
    )) {
      if (wanted.has(dependency)) place(dependency, path);
    }
    placed.add(id);
    out.push(id);
  };
  for (const id of pending) place(id, new Set());
  return out;
}

/** One plain line for the log. */
export function describeReasons(reasons: UsageReason[]): string {
  if (reasons.length === 0) return "nothing stored, nothing changed";
  const words: Record<UsageKind, string> = {
    table: "rows in",
    setting: "changed setting",
    secret: "saved secret",
    kv: "stored data",
    hosts: "hosts use",
    files: "files in its data folder",
    env: "environment variable",
    dependency: "needed by",
  };
  return reasons
    .slice(0, 4)
    .map((reason) => `${words[reason.kind]} ${reason.detail}`)
    .concat(reasons.length > 4 ? [`and ${reasons.length - 4} more`] : [])
    .join(", ");
}
