/**
 * Reads the device list of a tailnet, from Tailscale or a Headscale server.
 * Both answer with every device at once: neither API has pages.
 */

import type {
  PluginFetch,
  PluginFetchInit,
} from "../../plugins/sdk/backend.js";
import { readResponseTextLimited } from "../../network/safe-outbound-fetch.js";
import { SourceError } from "../../hosts/sources/types.js";

const TAILSCALE_API = "https://api.tailscale.com/api/v2";
const TIMEOUT_MS = 30_000;
const MAX_ANSWER_BYTES = 20 * 1024 * 1024;
const ONLINE_MS = 5 * 60 * 1000;
/** tskey-client-<client id>-<secret>, so the id needs no field of its own. */
const OAUTH_SECRET = /^tskey-client-([A-Za-z0-9]+)-[A-Za-z0-9]+$/;

export interface Device {
  id: string;
  /** The name in the tailnet, which follows a rename there. */
  name: string;
  /** The full MagicDNS name. Headscale does not give it. */
  dnsName: string | null;
  addresses: string[];
  /** Empty from Headscale, which does not say. */
  os: string;
  tags: string[];
  online: boolean;
  tailscaleSsh: boolean;
  /** False while an admin still has to let it into the tailnet. */
  approved: boolean;
}

export interface DeviceRequest {
  fetch: PluginFetch;
  key: string;
  signal?: AbortSignal;
}

function tailnetError(name: string, params?: { status: number }) {
  return new SourceError(`features.tailscale.errors.${name}`, params);
}

type Json = Record<string, unknown>;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const texts = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];

/** The guard's refusal sits in the cause once fetch has wrapped it. */
function isPrivateRefusal(error: unknown): boolean {
  for (let at = error; at instanceof Error; at = at.cause) {
    if (at.message.includes("Private destinations")) return true;
  }
  return false;
}

/** Nothing the other side answers ends up in an error or a log. */
async function request(
  { fetch, signal }: DeviceRequest,
  url: string,
  init: PluginFetchInit,
): Promise<Json> {
  signal?.throwIfAborted();
  const late = AbortSignal.timeout(TIMEOUT_MS);
  let status: number;
  let body: string;
  try {
    const response = await fetch(url, {
      ...init,
      redirect: "error",
      timeoutMs: TIMEOUT_MS,
      signal: signal ? AbortSignal.any([signal, late]) : late,
    });
    status = response.status;
    if (response.ok) {
      body = await readResponseTextLimited(response, MAX_ANSWER_BYTES);
    } else {
      body = "";
      await response.body?.cancel().catch(() => {});
    }
  } catch (error) {
    signal?.throwIfAborted();
    throw tailnetError(isPrivateRefusal(error) ? "private" : "unreachable");
  }
  if (status === 401) throw tailnetError("keyRefused");
  if (status === 403) throw tailnetError("noRights");
  if (status === 429) throw tailnetError("rateLimited");
  if (status < 200 || status > 299) throw tailnetError("status", { status });
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    throw tailnetError("badAnswer");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw tailnetError("badAnswer");
  }
  return value as Json;
}

/**
 * The devices in an answer. A wrong answer must not look like an empty
 * tailnet. Headscale may leave an empty list out.
 */
function records(answer: Json, key: string): Json[] {
  const list = answer[key];
  if (list == null && (key in answer || Object.keys(answer).length === 0)) {
    return [];
  }
  if (!Array.isArray(list)) throw tailnetError("badAnswer");
  return list.map((entry: Json | null) => {
    const id = entry?.nodeId || entry?.id;
    // Without an id a device could not be followed.
    if (typeof id !== "string" || id.length > 255) {
      throw tailnetError("badAnswer");
    }
    return entry!;
  });
}

function bearer(key: string) {
  // A header can't hold anything else, and no real key has it.
  if (!/^[\x21-\x7e]+$/.test(key)) throw tailnetError("keyRefused");
  return { headers: { Authorization: `Bearer ${key}` } };
}

/** An OAuth client never expires. Its secret buys a token for one hour. */
async function accessToken(input: DeviceRequest): Promise<string> {
  const clientId = OAUTH_SECRET.exec(input.key)?.[1];
  if (!clientId) return input.key;
  const answer = await request(input, `${TAILSCALE_API}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: input.key,
    }).toString(),
  }).catch((error: unknown) => {
    // OAuth answers a wrong client with a 400 too.
    throw error instanceof SourceError && error.params?.status === 400
      ? tailnetError("keyRefused")
      : error;
  });
  if (!text(answer.access_token)) throw tailnetError("badAnswer");
  return text(answer.access_token);
}

export async function tailscaleDevices(
  input: DeviceRequest,
): Promise<Device[]> {
  const token = await accessToken(input);
  const answer = await request(
    input,
    `${TAILSCALE_API}/tailnet/-/devices?fields=all`,
    bearer(token),
  );
  return records(answer, "devices").map((device) => {
    const dnsName = text(device.name);
    return {
      id: text(device.nodeId) || text(device.id),
      name: dnsName.split(".")[0] || text(device.hostname),
      dnsName: dnsName.includes(".") ? dnsName : null,
      addresses: texts(device.addresses),
      os: text(device.os),
      tags: texts(device.tags),
      online:
        device.connectedToControl === true ||
        Date.now() - Date.parse(text(device.lastSeen)) < ONLINE_MS,
      tailscaleSsh: device.sshEnabled === true,
      approved: device.authorized !== false,
    };
  });
}

/** The server's own address. A path is kept, for one behind a proxy. */
export function headscaleUrl(value: string): URL {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw tailnetError("badAddress");
  }
  url.pathname = url.pathname.replace(/(?<!\/)\/+$/, "");
  return url;
}

export async function headscaleDevices(
  input: DeviceRequest & { url: URL; allowPrivateHosts: string[] },
): Promise<Device[]> {
  const answer = await request(
    input,
    `${input.url.href.replace(/(?<!\/)\/+$/, "")}/api/v1/node`,
    { ...bearer(input.key), allowPrivateHosts: input.allowPrivateHosts },
  );
  // Nodes come with key material. Only these fields go any further.
  return records(answer, "nodes").map((node) => ({
    id: text(node.id),
    name: text(node.givenName) || text(node.name),
    dnsName: null,
    addresses: texts(node.ipAddresses),
    os: "",
    // `tags` since 0.28, two lists before that.
    tags: [
      ...texts(node.tags),
      ...texts(node.forcedTags),
      ...texts(node.validTags),
    ],
    online: node.online === true,
    tailscaleSsh: false,
    approved: true,
  }));
}
