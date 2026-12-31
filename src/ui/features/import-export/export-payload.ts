export type FieldGroup =
  | "connection"
  | "notes"
  | "tags"
  | "proxy"
  | "jumpHosts"
  | "featureFlags"
  | "advanced";

export interface ExportPayload {
  version?: string;
  exportedAt?: string;
  credentials?: Record<string, unknown>[];
  hosts: Record<string, unknown>[];
}

/**
 * What each optional group carries. Every other key belongs to the connection
 * and always goes, so a new host field is never left out by accident.
 */
const FIELD_GROUP_KEYS: Record<
  Exclude<FieldGroup, "connection">,
  string[]
> = {
  notes: ["notes", "customFields"],
  tags: ["tags", "pin", "color", "icon", "careful"],
  proxy: [
    "useSocks5",
    "socks5Host",
    "socks5Port",
    "socks5Username",
    "socks5Password",
    "socks5ProxyChain",
  ],
  jumpHosts: ["jumpHosts"],
  // Every plugin's host settings, enable switches included.
  featureFlags: ["pluginSettings", "forceKeyboardInteractive"],
  advanced: [
    "statusCheckEnabled",
    "statusCheckInterval",
    "terminalConfig",
    "sshOptions",
    "portKnockSequence",
  ],
};

export const SECRET_KEYS = [
  "password",
  "key",
  "keyPassword",
  "sudoPassword",
  "socks5Password",
];

const TUPLE_KEYS = ["name", "ip", "port", "username", "connectionType"];

/**
 * Keys inside a plugin's JSON host settings that hold secrets, per plugin and
 * field, from each manifest's `secretKeys`.
 */
type PluginSecretKeys = Record<string, Record<string, string[]>>;

/** Reads the secret keys the plugins declare in their host settings. */
export function pluginSecretKeys(
  summaries: Array<{
    id: string;
    contributes?: {
      settings?: {
        host?: { fields?: Array<{ key: string; secretKeys?: string[] }> };
      };
    } | null;
  }>,
): PluginSecretKeys {
  const result: PluginSecretKeys = {};
  for (const summary of summaries) {
    for (const field of summary.contributes?.settings?.host?.fields ?? []) {
      if (!field.secretKeys?.length) continue;
      (result[summary.id] ??= {})[field.key] = field.secretKeys;
    }
  }
  return result;
}

const NESTED_SECRET_ARRAYS: { container: string; field: string }[] = [
  { container: "socks5ProxyChain", field: "password" },
];

/** Rewrites each declared secret inside a plugin's JSON host settings. */
function mapPluginSecrets(
  pluginSettings: unknown,
  secrets: PluginSecretKeys,
  replace: (value: unknown) => unknown,
): unknown {
  if (!pluginSettings || typeof pluginSettings !== "object") {
    return pluginSettings;
  }
  const perPlugin: Record<string, unknown> = {};
  for (const [pluginId, values] of Object.entries(
    pluginSettings as Record<string, unknown>,
  )) {
    const copy = { ...(values as Record<string, unknown>) };
    for (const [field, keys] of Object.entries(secrets[pluginId] ?? {})) {
      const blob = copy[field];
      if (!blob || typeof blob !== "object") continue;
      const record = { ...(blob as Record<string, unknown>) };
      for (const key of keys) {
        if (key in record) record[key] = replace(record[key]);
      }
      copy[field] = record;
    }
    perPlugin[pluginId] = copy;
  }
  return perPlugin;
}

export function hostKey(host: Record<string, unknown>): string {
  return JSON.stringify(TUPLE_KEYS.map((k) => String(host[k] ?? "")));
}

export function buildExportPayload(
  raw: ExportPayload,
  selected: Set<string> | null,
  groups: Set<FieldGroup>,
  withCredentials: boolean,
  pluginSecrets: PluginSecretKeys = {},
): ExportPayload {
  const left = new Set(
    Object.entries(FIELD_GROUP_KEYS).flatMap(([group, keys]) =>
      groups.has(group as FieldGroup) ? [] : keys,
    ),
  );

  const hosts = (raw.hosts ?? [])
    .filter((host) => selected === null || selected.has(hostKey(host)))
    .map((host) => {
      const shaped: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(host)) {
        if (!left.has(key)) shaped[key] = value;
      }
      if (!withCredentials) {
        shaped.pluginSettings = mapPluginSecrets(
          shaped.pluginSettings,
          pluginSecrets,
          () => null,
        );
        for (const { container, field } of NESTED_SECRET_ARRAYS) {
          const arr = shaped[container];
          if (Array.isArray(arr)) {
            shaped[container] = arr.map((entry) =>
              entry && typeof entry === "object"
                ? { ...(entry as Record<string, unknown>), [field]: null }
                : entry,
            );
          }
        }
      }
      return shaped;
    });

  const result: ExportPayload = { ...raw, hosts };

  if (raw.credentials) {
    const used = new Set(
      hosts.map((host) => host.credentialAlias).filter(Boolean),
    );
    result.credentials = raw.credentials.filter((entry) =>
      used.has(entry.alias),
    );
  }

  return result;
}

const SECRET_NAME = /password|passphrase|secret|token|key/i;

/** The protocol logins with their passwords and secret fields hidden. */
function maskLogins(logins: unknown): unknown {
  if (!logins || typeof logins !== "object") return logins;
  const hide = (value: unknown) => (value ? "<included>" : value);
  const out: Record<string, unknown> = {};
  for (const [protocol, login] of Object.entries(
    logins as Record<string, Record<string, unknown>>,
  )) {
    const copy = { ...login };
    if ("password" in copy) copy.password = hide(copy.password);
    if (copy.fields && typeof copy.fields === "object") {
      copy.fields = Object.fromEntries(
        Object.entries(copy.fields as Record<string, unknown>).map(
          ([key, value]) => [
            key,
            SECRET_NAME.test(key) ? hide(value) : value,
          ],
        ),
      );
    }
    out[protocol] = copy;
  }
  return out;
}

export function maskSecrets(
  payload: ExportPayload,
  pluginSecrets: PluginSecretKeys = {},
): ExportPayload {
  return {
    ...payload,
    hosts: payload.hosts.map((host) => {
      const masked = { ...host };
      for (const key of SECRET_KEYS) {
        if (
          masked[key] !== undefined &&
          masked[key] !== null &&
          masked[key] !== ""
        ) {
          masked[key] = "<included>";
        }
      }
      if (masked.protocolAuth) {
        masked.protocolAuth = maskLogins(masked.protocolAuth);
      }
      masked.pluginSettings = mapPluginSecrets(
        masked.pluginSettings,
        pluginSecrets,
        (value) => (value ? "<included>" : value),
      );
      for (const { container, field } of NESTED_SECRET_ARRAYS) {
        const arr = masked[container];
        if (Array.isArray(arr)) {
          masked[container] = arr.map((entry) => {
            if (entry && typeof entry === "object") {
              const record = entry as Record<string, unknown>;
              if (record[field]) return { ...record, [field]: "<included>" };
            }
            return entry;
          });
        }
      }
      return masked;
    }),
  };
}
