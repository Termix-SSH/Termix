import {
  ANSWER_TIMEOUT_MS,
  FETCH_TIMEOUT_MS,
  credentialFields,
  isDotSegment,
  matchesSearch,
  pickItem,
  PickPathError,
  readJson,
  requestJson,
  trimBase,
  type PickItem,
  type ProviderSource,
  type SecretProvider,
} from "./types.js";
import type { PluginFetch } from "../../../plugins/sdk/backend.js";

/**
 * HashiCorp Vault (or OpenBao) KV secrets, version 1 or 2, with a token or an
 * AppRole role id and secret id.
 * vault://<mount>/<path/to/secret>#<key>
 */
export interface VaultReference {
  mount: string;
  path: string;
  key: string;
}

/** Vault's own endpoints, which are not secrets anyone stored. */
const RESERVED_MOUNTS = ["auth", "sys", "identity", "cubbyhole"];

function isKvPath(mount: string, path: string): boolean {
  const parts = `${mount}/${path}`.split("/").filter(Boolean);
  return (
    parts.length > 0 &&
    !RESERVED_MOUNTS.includes(parts[0].toLowerCase()) &&
    !parts.some(isDotSegment)
  );
}

export function parseVaultReference(raw: string): VaultReference | null {
  const match = /^vault:\/\/([^/#?]+)\/([^#?]+)#([^#?]+)$/i.exec(raw.trim());
  if (!match) return null;
  try {
    const mount = decodeURIComponent(match[1]);
    const path = match[2]
      .split("/")
      .filter(Boolean)
      .map((part) => decodeURIComponent(part))
      .join("/");
    if (!isKvPath(mount, path)) return null;
    return { mount, path, key: decodeURIComponent(match[3]) };
  } catch {
    return null;
  }
}

function pathOf(...parts: string[]): string {
  return parts
    .flatMap((part) => part.split("/"))
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
}

async function vaultToken(
  fetch: PluginFetch,
  source: ProviderSource,
): Promise<{ token: string; headers: Record<string, string> }> {
  const fields = credentialFields(source.credential);
  const token = fields.token || (fields.roleId ? "" : source.credential.trim());
  const headers: Record<string, string> = fields.namespace
    ? { "X-Vault-Namespace": fields.namespace }
    : {};
  if (token) return { token, headers };
  if (!fields.roleId || !fields.secretId) {
    throw new Error("Vault needs a token, or an AppRole role id and secret id");
  }
  const login = await requestJson<{ auth?: { client_token?: string } }>(
    fetch,
    source,
    `${trimBase(source.baseUrl)}/v1/auth/${pathOf(fields.approleMount || "approle")}/login`,
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        role_id: fields.roleId,
        secret_id: fields.secretId,
      }),
      label: "Vault AppRole login",
    },
  );
  const clientToken = login.auth?.client_token;
  if (!clientToken) throw new Error("Vault AppRole login gave no token");
  return { token: clientToken, headers };
}

async function readKv(
  fetch: PluginFetch,
  source: ProviderSource,
  headers: Record<string, string>,
  url: string,
): Promise<Record<string, unknown> | null> {
  const response = await fetch(url, {
    headers,
    timeoutMs: FETCH_TIMEOUT_MS,
    signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    allowPrivateHosts: source.allowedPrivateHosts,
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Vault read failed: HTTP ${response.status}`);
  }
  return readJson<Record<string, unknown>>(response, "Vault read");
}

/**
 * KV v2 keeps secrets under <mount>/data/<path> and lists them under
 * <mount>/metadata/<path>; v1 does both at <mount>/<path>. A token that may
 * only use a v1 path is refused on the v2 one, so a 403 there still tries v1
 * before giving up. The other way round it is a v2 secret that is gone.
 */
async function kvData(
  fetch: PluginFetch,
  source: ProviderSource,
  { mount, path }: { mount: string; path: string },
  mode: "read" | "list",
): Promise<Record<string, unknown> | null> {
  const { token, headers } = await vaultToken(fetch, source);
  const get = async (...parts: string[]) => {
    const answer = await readKv(
      fetch,
      source,
      { ...headers, "X-Vault-Token": token },
      `${trimBase(source.baseUrl)}/v1/${pathOf(...parts)}${mode === "list" ? "?list=true" : ""}`,
    );
    return (answer?.data as Record<string, unknown> | undefined) ?? null;
  };
  const isRefusal = (error: unknown) =>
    error instanceof Error && error.message.endsWith("HTTP 403");
  let refused: unknown = null;
  try {
    const v2 = await get(mount, mode === "list" ? "metadata" : "data", path);
    const data = mode === "list" ? v2 : v2?.data;
    if (data) return data as Record<string, unknown>;
  } catch (error) {
    if (!isRefusal(error)) throw error;
    refused = error;
  }
  const v1 = await get(mount, path).catch((error: unknown) => {
    if (refused || !isRefusal(error)) throw error;
    return null;
  });
  // A namespaced token lookup answers like a v1 secret. Never hand that out.
  if (v1 && Object.values(v1).includes(token)) return null;
  if (!v1 && refused) throw refused;
  return v1;
}

/** A picker path: the encoded mount, then the encoded parts of the path. */
function parsePickPath(raw: string): { mount: string; path: string } {
  try {
    const [mount = "", ...rest] = raw
      .split("/")
      .filter(Boolean)
      .map((part) => decodeURIComponent(part));
    const path = rest.join("/");
    if (isKvPath(mount, path)) return { mount, path };
  } catch {
    // Not one of ours.
  }
  throw new PickPathError();
}

async function listMounts(
  fetch: PluginFetch,
  source: ProviderSource,
): Promise<PickItem[]> {
  const { token, headers } = await vaultToken(fetch, source);
  const mounts = await requestJson<{
    data?: { secret?: Record<string, { type?: string }> };
  }>(fetch, source, `${trimBase(source.baseUrl)}/v1/sys/internal/ui/mounts`, {
    headers: { ...headers, "X-Vault-Token": token },
    label: "Vault mount list",
  });
  return Object.entries(mounts.data?.secret ?? {})
    .filter(([, mount]) => mount.type === "kv" || mount.type === "generic")
    .map(([mount]) => {
      const name = mount.replace(/(?<!\/)\/+$/, "");
      return pickItem({
        id: name,
        name,
        type: "folder",
        path: encodeURIComponent(name),
      });
    });
}

export const vaultProvider: SecretProvider<VaultReference> = {
  kind: "hashicorp-vault",
  scheme: "vault",
  needsCredential: true,
  parseReference: parseVaultReference,
  async resolve(fetch, source, ref) {
    const data = await kvData(fetch, source, ref, "read");
    if (!data) {
      throw new Error(`Vault secret "${ref.mount}/${ref.path}" not found`);
    }
    const value = data[ref.key];
    if (typeof value !== "string") {
      throw new Error(`Vault key "${ref.key}" not found in "${ref.path}"`);
    }
    return value;
  },
  async listItems(fetch, source, { path, search }) {
    if (!path) {
      return (await listMounts(fetch, source)).filter((item) =>
        matchesSearch(item.name, search),
      );
    }
    const at = parsePickPath(path);
    const keys = (await kvData(fetch, source, at, "list"))?.keys;
    const base = [at.mount, ...at.path.split("/")]
      .filter(Boolean)
      .map(encodeURIComponent)
      .join("/");
    return (Array.isArray(keys) ? keys.map(String) : [])
      .map((key) => {
        const name = key.replace(/(?<!\/)\/+$/, "");
        return pickItem({
          id: key,
          name,
          type: key.endsWith("/") ? "folder" : "item",
          path: `${base}/${encodeURIComponent(name)}`,
        });
      })
      .filter((item) => matchesSearch(item.name, search));
  },
  async listFields(fetch, source, item) {
    const at = parsePickPath(item);
    if (!at.path) throw new PickPathError();
    const data = (await kvData(fetch, source, at, "read")) ?? {};
    return Object.keys(data)
      .filter((key) => typeof data[key] === "string")
      .map((key) => ({
        name: key,
        reference: `vault://${item}#${encodeURIComponent(key)}`,
      }));
  },
  async test(fetch, source) {
    const { token, headers } = await vaultToken(fetch, source);
    const self = await requestJson<{ data?: { display_name?: string } }>(
      fetch,
      source,
      `${trimBase(source.baseUrl)}/v1/auth/token/lookup-self`,
      {
        headers: { ...headers, "X-Vault-Token": token },
        label: "Vault token lookup",
      },
    );
    return self.data?.display_name
      ? `Signed in as ${self.data.display_name}`
      : "Signed in";
  },
};
