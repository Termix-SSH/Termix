import crypto from "node:crypto";
import type { PluginFetch } from "../../../plugins/sdk/backend.js";
import { readResponseLimited } from "../../../network/safe-outbound-fetch.js";
import type { KeepassEntry } from "../keepass/read-file.js";
import {
  ANSWER_TIMEOUT_MS,
  FETCH_TIMEOUT_MS,
  credentialFields,
  matchesSearch,
  pickItem,
  PickPathError,
  type PickItem,
  type ProviderSource,
  type SecretProvider,
} from "./types.js";

/**
 * A KeePass database (.kdbx, version 3 or 4) served over HTTP(S), like a
 * WebDAV share or Nextcloud. The source URL is the file's address, never a
 * path on the Termix server.
 * kdbx://<group>/<sub group>/<entry title>[#field]
 */
export interface KeepassReference {
  groups: string[];
  title: string;
  /** Password when left out. */
  field: string;
}

const PREFIX = "kdbx://";
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const CACHE_MS = 5 * 60_000;
const MAX_CACHED = 10;

export function parseKeepassReference(raw: string): KeepassReference | null {
  const value = raw.trim();
  if (!value.toLowerCase().startsWith(PREFIX)) return null;
  const rest = value.slice(PREFIX.length);
  const hash = rest.lastIndexOf("#");
  const path = hash === -1 ? rest : rest.slice(0, hash);
  try {
    const groups = path.split("/").map((part) => decodeURIComponent(part));
    if (groups.some((part) => !part)) return null;
    const title = groups.pop()!;
    const field = hash === -1 ? "" : decodeURIComponent(rest.slice(hash + 1));
    return { groups, title, field: field || "Password" };
  } catch {
    return null;
  }
}

/** KeePass's own fields by the names people type. */
const STANDARD_FIELDS: Record<string, string> = {
  password: "Password",
  username: "UserName",
  user: "UserName",
  url: "URL",
  notes: "Notes",
  title: "Title",
};
const SHOWN_NAMES: Record<string, string> = {
  Password: "password",
  UserName: "username",
  URL: "url",
  Notes: "notes",
};

const fieldName = (field: string): string =>
  Object.hasOwn(STANDARD_FIELDS, field.toLowerCase())
    ? STANDARD_FIELDS[field.toLowerCase()]
    : field;

/** Opened files, so a page of hosts does not download and unlock each time. */
const opened = new Map<
  string,
  { entries: Promise<KeepassEntry[]>; at: number }
>();

/** Test seam. */
export function clearKeepassCache(): void {
  opened.clear();
}

async function download(
  fetch: PluginFetch,
  source: ProviderSource,
): Promise<KeepassEntry[]> {
  const fields = credentialFields(source.credential);
  if (!fields.masterPassword && !fields.keyFile) {
    throw new Error("KeePass needs the master password or a key file");
  }
  const login = `${fields.httpUsername}:${fields.httpPassword ?? ""}`;
  const response = await fetch(source.baseUrl, {
    headers: fields.httpUsername
      ? { Authorization: `Basic ${Buffer.from(login).toString("base64")}` }
      : {},
    timeoutMs: FETCH_TIMEOUT_MS,
    signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    allowPrivateHosts: source.allowedPrivateHosts,
  });
  if (!response.ok) {
    throw new Error(
      `Downloading the KeePass file failed: HTTP ${response.status}`,
    );
  }
  const file = await readResponseLimited(response, MAX_FILE_BYTES).catch(
    (error: Error) => {
      throw /exceeds/.test(error.message)
        ? new Error("The KeePass file is larger than 10 MB")
        : error;
    },
  );
  const { openKeepassFile } = await import("../keepass/open.js");
  return openKeepassFile({
    file,
    masterPassword: fields.masterPassword ?? "",
    keyFile: fields.keyFile ?? "",
  });
}

function open(
  fetch: PluginFetch,
  source: ProviderSource,
): Promise<KeepassEntry[]> {
  // The allowlist is in the key, so a host taken off it stops working at once.
  const key = crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        source.baseUrl,
        source.credential,
        source.allowedPrivateHosts,
      ]),
    )
    .digest("hex");
  const now = Date.now();
  for (const [other, { at }] of opened) {
    if (now - at >= CACHE_MS) opened.delete(other);
  }
  const cached = opened.get(key);
  if (cached) return cached.entries;
  if (opened.size >= MAX_CACHED) opened.delete(opened.keys().next().value!);
  const entries = download(fetch, source);
  opened.set(key, { entries, at: now });
  entries.catch(() => {
    if (opened.get(key)?.entries === entries) opened.delete(key);
  });
  return entries;
}

const joinPath = (parts: string[]) => parts.map(encodeURIComponent).join("/");

function findEntry(
  entries: KeepassEntry[],
  groups: string[],
  title: string,
): KeepassEntry | undefined {
  const at = joinPath(groups);
  return entries.find(
    (entry) => entry.title === title && joinPath(entry.path) === at,
  );
}

export const keepassProvider: SecretProvider<KeepassReference> = {
  kind: "keepass",
  scheme: "kdbx",
  needsCredential: true,
  parseReference: parseKeepassReference,
  async resolve(fetch, source, { groups, title, field }) {
    const entry = findEntry(await open(fetch, source), groups, title);
    if (!entry) throw new Error(`KeePass entry "${title}" not found`);
    const value = entry.fields.get(fieldName(field));
    if (value === undefined) {
      throw new Error(`Field "${field}" not found in KeePass entry "${title}"`);
    }
    return value;
  },
  /** One group's sub groups and entries. A search looks below it as well. */
  async listItems(fetch, source, { path, search }) {
    let at: string;
    try {
      at = joinPath(path.split("/").filter(Boolean).map(decodeURIComponent));
    } catch {
      throw new PickPathError();
    }
    const items = new Map<string, PickItem>();
    for (const { id, path: groups, title } of await open(fetch, source)) {
      const depth = at ? at.split("/").length : 0;
      if (joinPath(groups.slice(0, depth)) !== at) continue;
      if (search.trim() || groups.length === depth) {
        if (!matchesSearch(title, search)) continue;
        items.set(
          id,
          pickItem({
            id,
            name: title,
            type: "item",
            folder:
              groups.length > depth ? groups.slice(depth).join(" / ") : null,
            path: joinPath([...groups, title]),
          }),
        );
      } else {
        const folder = joinPath(groups.slice(0, depth + 1));
        items.set(
          `/${folder}`,
          pickItem({
            id: folder,
            name: groups[depth],
            type: "folder",
            path: folder,
          }),
        );
      }
    }
    return [...items.values()];
  },
  async listFields(fetch, source, item) {
    const ref = parseKeepassReference(`${PREFIX}${item}`);
    if (!ref || item.includes("#")) throw new PickPathError();
    const entry = findEntry(await open(fetch, source), ref.groups, ref.title);
    if (!entry) throw new PickPathError();
    const names = [...entry.fields.keys()].filter((name) => name !== "Title");
    return [
      ...Object.keys(SHOWN_NAMES).filter((name) => names.includes(name)),
      ...names.filter((name) => !SHOWN_NAMES[name]),
    ].map((name) => {
      const shown = SHOWN_NAMES[name] ?? name;
      return {
        name: shown,
        reference: `${PREFIX}${item}#${encodeURIComponent(shown)}`,
      };
    });
  },
  async test(fetch, source) {
    const count = (await open(fetch, source)).length;
    return `Opened, ${count} ${count === 1 ? "entry" : "entries"}`;
  },
};
