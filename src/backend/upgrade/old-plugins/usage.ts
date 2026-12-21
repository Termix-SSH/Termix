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

export type UsageKind =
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

function settingDefaults(manifest: OldManifest): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const settings = manifest.contributes?.settings;
  const add = (
    scope: string,
    fields: Array<{ key?: string; default?: unknown }> | undefined,
  ) => {
    for (const field of Array.isArray(fields) ? fields : []) {
      if (typeof field?.key === "string")
        out.set(`${scope}:${field.key}`, field.default);
    }
  };
  add("admin", settings?.admin);
  add("user", settings?.user);
  add("host", settings?.host?.fields);
  return out;
}

/** Why a plugin counts as used. Empty means unused. */
export function usageReasons(facts: OldPluginFacts): UsageReason[] {
  const reasons: UsageReason[] = [];
  for (const table of facts.tables) {
    const seeded = SELF_WRITTEN_ROWS[table.name];
    const rows = table.rows ?? 1;
    if (seeded) {
      if ((table.userRows ?? 0) > 0 || rows !== seeded.rows)
        reasons.push({ kind: "table", detail: table.name });
    } else if (rows > 0) {
      reasons.push({ kind: "table", detail: table.name });
    }
  }

  const defaults = settingDefaults(facts.manifest);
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

  const noise = SELF_WRITTEN_KV[facts.id] ?? [];
  for (const row of facts.kv) {
    if (noise.some((pattern) => pattern.test(row.key))) continue;
    if (isEmpty(parseValue(row.value))) continue;
    reasons.push({ kind: "kv", detail: row.key });
  }

  const auth = facts.manifest.contributes?.auth;
  for (const type of Array.isArray(auth?.sshAuthTypes)
    ? auth.sshAuthTypes
    : []) {
    if (facts.hostAuthTypes.has(type))
      reasons.push({ kind: "hosts", detail: type });
  }
  if (facts.hostOverrides.has(facts.id))
    reasons.push({ kind: "hosts", detail: "defaults" });

  const fileNoise = SELF_WRITTEN_FILES[facts.id] ?? [];
  const files = facts.files.filter(
    (file) => !fileNoise.some((pattern) => pattern.test(file)),
  );
  if (files.length > 0) reasons.push({ kind: "files", detail: files[0] });

  for (const variable of Array.isArray(facts.manifest.env)
    ? facts.manifest.env
    : []) {
    const name = typeof variable?.name === "string" ? variable.name : "";
    if (name && facts.env[name]?.trim())
      reasons.push({ kind: "env", detail: name });
  }
  return reasons;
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
