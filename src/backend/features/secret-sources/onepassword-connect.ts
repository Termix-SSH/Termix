import type { PluginFetch } from "../../plugins/sdk/backend.js";
import {
  ANSWER_TIMEOUT_MS,
  FETCH_TIMEOUT_MS,
  matchesSearch,
  pickItem,
  PickPathError,
  readJson,
  type PickField,
  type PickItem,
  type PickQuery,
} from "./providers/types.js";

/**
 * The slice of the 1Password Connect REST API needed to resolve a secret
 * reference: find the vault, find the item, read one field.
 * https://developer.1password.com/docs/connect/api-reference
 */

export interface SecretReference {
  vault: string;
  item: string;
  /** Only when the reference names one. */
  section?: string;
  field: string;
}

/** What Connect uses for vault and item ids. */
const ID = /^[A-Za-z0-9_-]+$/;

/** op://<vault>/<item>[/<section>]/<field>  (a trailing ?query, as in ?ssh-format=openssh, is ignored) */
export function parseSecretReference(raw: string): SecretReference | null {
  const match = /^op:\/\/([^?]+)(?:\?.*)?$/i.exec(raw.trim());
  if (!match) return null;
  try {
    const parts = match[1].split("/").map(decodeURIComponent);
    if (parts.some((part) => !part)) return null;
    if (parts.length === 3) {
      const [vault, item, field] = parts;
      return { vault, item, field };
    }
    if (parts.length !== 4) return null;
    const [vault, item, section, field] = parts;
    return { vault, item, section, field };
  } catch {
    return null;
  }
}

export interface ConnectSource {
  baseUrl: string;
  token: string;
  allowedPrivateHosts: readonly string[];
}

async function connectGet<T>(
  fetch: PluginFetch,
  source: ConnectSource,
  path: string,
): Promise<T> {
  const base = source.baseUrl.replace(/(?<!\/)\/+$/, "");
  const response = await fetch(`${base}${path}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${source.token}` },
    timeoutMs: FETCH_TIMEOUT_MS,
    signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    allowPrivateHosts: source.allowedPrivateHosts,
  });
  if (!response.ok) {
    throw new Error(
      `1Password Connect ${path} failed: HTTP ${response.status}`,
    );
  }
  return readJson<T>(response, "1Password Connect");
}

function eqFilter(value: string): string {
  return encodeURIComponent(`title eq "${value.replace(/["\\]/g, "\\$&")}"`);
}

interface ConnectVault {
  id: string;
  name: string;
}
interface ConnectItemSummary {
  id: string;
  title: string;
}
interface ConnectField {
  id: string;
  label?: string;
  purpose?: string;
  type?: string;
  value?: string;
  section?: { id?: string; label?: string };
}

/** Reachability + token validity: the vault list needs a valid token. */
export async function testConnectSource(
  fetch: PluginFetch,
  source: ConnectSource,
): Promise<number> {
  const vaults = await connectGet<ConnectVault[]>(fetch, source, "/v1/vaults");
  return vaults.length;
}

const byIdOrName =
  (name: string) =>
  (candidate: { id: string; name?: string; title?: string }) =>
    candidate.id === name ||
    (candidate.name ?? candidate.title ?? "").toLowerCase() ===
      name.toLowerCase();

export async function resolveConnectReference(
  fetch: PluginFetch,
  source: ConnectSource,
  ref: SecretReference,
): Promise<string> {
  const vaults = await connectGet<ConnectVault[]>(
    fetch,
    source,
    `/v1/vaults?filter=${eqFilter(ref.vault)}`,
  );
  const vault =
    vaults.find(byIdOrName(ref.vault)) ??
    (await connectGet<ConnectVault[]>(fetch, source, "/v1/vaults")).find(
      byIdOrName(ref.vault),
    );
  if (!vault) throw new Error(`1Password vault "${ref.vault}" not found`);

  const items = await connectGet<ConnectItemSummary[]>(
    fetch,
    source,
    `/v1/vaults/${encodeURIComponent(vault.id)}/items?filter=${eqFilter(ref.item)}`,
  );
  const summary =
    items.find(byIdOrName(ref.item)) ??
    (ref.item.length >= 26 ? { id: ref.item, title: ref.item } : undefined);
  if (!summary) {
    throw new Error(`1Password item "${ref.item}" not found in "${ref.vault}"`);
  }

  const item = await connectGet<{ fields?: ConnectField[] }>(
    fetch,
    source,
    `/v1/vaults/${encodeURIComponent(vault.id)}/items/${encodeURIComponent(summary.id)}`,
  );
  const wanted = ref.field.toLowerCase();
  const section = ref.section?.toLowerCase();
  const fields = (item.fields ?? []).filter(
    (f) =>
      !section ||
      f.section?.id?.toLowerCase() === section ||
      f.section?.label?.toLowerCase() === section,
  );
  const byId = fields.find((f) => f.id === ref.field);
  const field =
    byId ??
    fields.find(
      (f) =>
        f.label?.toLowerCase() === wanted ||
        f.purpose?.toLowerCase() === wanted ||
        (wanted === "private key" && f.id === "private_key") ||
        (wanted === "private_key" && f.label?.toLowerCase() === "private key"),
    );
  if (!field?.value) {
    throw new Error(
      `1Password field "${ref.field}" not found on "${ref.item}"`,
    );
  }
  return field.value;
}

export async function listConnectItems(
  fetch: PluginFetch,
  source: ConnectSource,
  { path, search }: PickQuery,
): Promise<PickItem[]> {
  if (!path) {
    const vaults = await connectGet<ConnectVault[]>(
      fetch,
      source,
      "/v1/vaults",
    );
    return vaults
      .filter((vault) => matchesSearch(vault.name, search))
      .map(({ id, name }) => pickItem({ id, name, type: "folder", path: id }));
  }
  if (!ID.test(path)) throw new PickPathError();
  const items = await connectGet<ConnectItemSummary[]>(
    fetch,
    source,
    `/v1/vaults/${path}/items`,
  );
  return items
    .filter((item) => matchesSearch(item.title, search))
    .map(({ id, title }) =>
      pickItem({ id, name: title, type: "item", path: `${path}/${id}` }),
    );
}

/** An item's filled fields, by id since labels can repeat. */
export async function listConnectFields(
  fetch: PluginFetch,
  source: ConnectSource,
  path: string,
): Promise<PickField[]> {
  const ids = path.split("/");
  if (ids.length !== 2 || !ids.every((id) => ID.test(id))) {
    throw new PickPathError();
  }
  const item = await connectGet<{ fields?: ConnectField[] }>(
    fetch,
    source,
    `/v1/vaults/${ids[0]}/items/${ids[1]}`,
  );
  return (item.fields ?? [])
    .filter((field) => field.value)
    .map(({ id, label }) => ({
      name: label || id,
      reference: `op://${path}/${encodeURIComponent(id)}`,
    }));
}
