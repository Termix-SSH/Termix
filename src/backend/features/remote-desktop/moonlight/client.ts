import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { StringDecoder } from "node:string_decoder";
import { isRecord } from "../../../utils/values.js";

const REQUEST_TIMEOUT_MS = 15_000;
/** Real answers are a few KB. */
const MAX_ANSWER_BYTES = 4 * 1024 * 1024;
/** Each PC in the list costs one more request. */
const MAX_HOSTS = 500;

export interface MoonlightConfig {
  url: string;
  username: string;
  password: string;
  ignoreCert: boolean;
}

export interface MoonlightHost {
  id: number;
  name: string;
  address: string;
  port: number | null;
  paired: boolean;
  online: boolean;
  shared: boolean;
}

interface MoonlightApp {
  id: number;
  title: string;
}

export type MoonlightErrorCode =
  "not-configured" | "bad-login" | "unreachable" | "needs-admin" | "refused";

export class MoonlightError extends Error {
  constructor(
    readonly code: MoonlightErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MoonlightError";
  }
}

interface MoonlightPairing {
  pin: string;
  /** Settles once Sunshine accepts or refuses the PIN. */
  result: Promise<boolean>;
}

export interface MoonlightClient {
  check(): Promise<void>;
  listHosts(): Promise<MoonlightHost[]>;
  addHost(address: string, port: number): Promise<MoonlightHost>;
  listApps(hostId: number): Promise<MoonlightApp[]>;
  pair(hostId: number, signal: AbortSignal): Promise<MoonlightPairing>;
  /** The saved server and a signed in session, for the stream proxy. */
  session(): Promise<{ config: MoonlightConfig; token: string }>;
  /** Drops the session so the next call signs in again. */
  forget(): void;
}

interface RequestOptions {
  query?: Record<string, string | number>;
  json?: unknown;
  /** Zero leaves the socket waiting, for a PIN someone has yet to type. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

function apiUrl(
  config: MoonlightConfig,
  path: string,
  query: RequestOptions["query"],
): URL {
  const url = new URL(config.url);
  url.pathname = `${url.pathname.replace(/(?<!\/)\/+$/, "")}/api${path}`;
  url.search = "";
  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, String(value));
  }
  return url;
}

function open(
  config: MoonlightConfig,
  method: string,
  path: string,
  token: string | null,
  options: RequestOptions = {},
): Promise<IncomingMessage> {
  const url = apiUrl(config, path, options.query);
  const body =
    options.json === undefined ? undefined : JSON.stringify(options.json);
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    const failed = (error: Error) =>
      reject(
        new MoonlightError(
          "unreachable",
          `Could not reach Moonlight Web: ${error.message}`,
        ),
      );
    const send = url.protocol === "https:" ? https.request : http.request;
    // Typed as https options, which http.request takes too.
    const init: https.RequestOptions = {
      method,
      signal: options.signal,
      rejectUnauthorized: !config.ignoreCert,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body
          ? {
              "content-type": "application/json",
              "content-length": Buffer.byteLength(body),
            }
          : {}),
      },
    };
    const request = send(url, init, resolve);
    if (timeoutMs > 0) {
      request.setTimeout(timeoutMs, () =>
        request.destroy(new Error("timed out")),
      );
    }
    request.on("error", failed);
    request.end(body);
  });
}

/** The text of an answer as it arrives, cut off when it never ends. */
async function* readChunks(response: IncomingMessage): AsyncGenerator<string> {
  const decoder = new StringDecoder("utf8");
  let size = 0;
  for await (const chunk of response) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_ANSWER_BYTES) {
      throw new MoonlightError("refused", "Moonlight Web sent too much data");
    }
    yield decoder.write(bytes);
  }
  yield decoder.end();
}

async function readText(response: IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of readChunks(response)) text += chunk;
  return text;
}

/** Yields each line of a streamed JSON response as it arrives. */
async function* readLines(response: IncomingMessage): AsyncGenerator<string> {
  let pending = "";
  for await (const chunk of readChunks(response)) {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim()) yield line;
    }
  }
  if (pending.trim()) yield pending;
}

type Json = Record<string, unknown>;

/** One JSON object from Moonlight Web, or an error a person can read. */
function readObject(text: string): Json {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Reported below with everything else that is not an object.
  }
  if (isRecord(parsed)) return parsed;
  throw new MoonlightError(
    "refused",
    "Moonlight Web sent an answer Termix can't read",
  );
}

function sessionFrom(response: IncomingMessage): string | null {
  for (const cookie of response.headers["set-cookie"] ?? []) {
    const match = /^mlSession=([^;]+)/.exec(cookie);
    if (match) return match[1];
  }
  return null;
}

async function ensureOk(
  response: IncomingMessage,
  action: string,
): Promise<IncomingMessage> {
  const status = response.statusCode ?? 0;
  if (status >= 200 && status < 300) return response;
  response.resume();
  if (status === 403) {
    throw new MoonlightError(
      "needs-admin",
      "The saved Moonlight Web login must be an admin",
    );
  }
  throw new MoonlightError(
    "refused",
    `Moonlight Web could not ${action} (HTTP ${status})`,
  );
}

// String() and Number() throw on an object that replaces its own toString.
const plain = (value: unknown): string | number | undefined =>
  typeof value === "string" || typeof value === "number" ? value : undefined;

function toHost(value: unknown): MoonlightHost {
  const raw = isRecord(value) ? value : {};
  return {
    id: Number(plain(raw.host_id)),
    name: String(plain(raw.name) ?? ""),
    address: typeof raw.address === "string" ? raw.address : "",
    port: typeof raw.http_port === "number" ? raw.http_port : null,
    paired: raw.paired === "Paired",
    online: raw.server_state != null,
    shared: raw.owner === "Global",
  };
}

export function createMoonlightClient(
  readConfig: () => Promise<MoonlightConfig | null>,
): MoonlightClient {
  let session: { key: string; token: string } | null = null;

  const requireConfig = async (): Promise<MoonlightConfig> => {
    const config = await readConfig();
    if (!config) {
      throw new MoonlightError(
        "not-configured",
        "Moonlight Web is not set up in the admin settings",
      );
    }
    return config;
  };

  const login = async (config: MoonlightConfig): Promise<string> => {
    const key = `${config.url}\n${config.username}\n${config.password}`;
    if (session?.key === key) return session.token;
    const response = await open(config, "POST", "/login", null, {
      json: { name: config.username, password: config.password },
    });
    response.resume();
    const status = response.statusCode ?? 0;
    if (status === 401 || status === 404) {
      throw new MoonlightError(
        "bad-login",
        "Moonlight Web refused the saved login",
      );
    }
    const token = sessionFrom(response);
    if (status < 200 || status >= 300 || !token) {
      throw new MoonlightError(
        "refused",
        `Moonlight Web could not sign in (HTTP ${status})`,
      );
    }
    session = { key, token };
    return token;
  };

  /** Signs in again once when the saved session has expired. */
  const call = async (
    method: string,
    path: string,
    action: string,
    options?: RequestOptions,
  ): Promise<IncomingMessage> => {
    const config = await requireConfig();
    const first = await open(
      config,
      method,
      path,
      await login(config),
      options,
    );
    if (first.statusCode !== 401) return ensureOk(first, action);
    first.resume();
    session = null;
    return ensureOk(
      await open(config, method, path, await login(config), options),
      action,
    );
  };

  const hostDetails = async (host: MoonlightHost): Promise<MoonlightHost> => {
    try {
      const response = await call("GET", "/host", "read a PC", {
        query: { host_id: host.id },
      });
      const parsed = readObject(await readText(response));
      return { ...toHost(parsed.host), id: host.id, online: host.online };
    } catch {
      return host;
    }
  };

  const listHosts = async (): Promise<MoonlightHost[]> => {
    const response = await call("GET", "/hosts", "list PCs");
    const hosts = new Map<number, MoonlightHost>();
    // The first line lists every host, each later line updates one.
    for await (const line of readLines(response)) {
      const parsed = readObject(line);
      const rows: unknown[] = Array.isArray(parsed.hosts)
        ? parsed.hosts
        : [parsed];
      for (const row of rows) {
        const host = toHost(row);
        if (!Number.isInteger(host.id)) continue;
        if (hosts.has(host.id) || hosts.size < MAX_HOSTS) {
          hosts.set(host.id, host);
        }
      }
    }
    return Promise.all([...hosts.values()].map(hostDetails));
  };

  const share = async (hostId: number): Promise<void> => {
    const response = await call("PATCH", "/host", "share a PC", {
      json: { host_id: hostId, change_owner: true, owner: null },
    });
    response.resume();
  };

  return {
    session: async () => {
      const config = await requireConfig();
      return { config, token: await login(config) };
    },
    forget: () => {
      session = null;
    },
    check: async () => {
      (await call("GET", "/authenticate", "check the login")).resume();
    },

    listHosts,

    addHost: async (address, port) => {
      const known = (await listHosts()).find(
        (host) => host.address === address && host.port === port,
      );
      if (known) {
        if (!known.shared) await share(known.id);
        return { ...known, shared: true };
      }
      const response = await call("POST", "/host", "add the PC", {
        json: { address, http_port: port },
      });
      const parsed = readObject(await readText(response));
      const added = toHost(parsed.host);
      if (!Number.isInteger(added.id)) {
        throw new MoonlightError(
          "refused",
          "Moonlight Web did not say which PC it added",
        );
      }
      // A private host and its pairing only work for the login that added it.
      await share(added.id);
      return { ...added, shared: true };
    },

    listApps: async (hostId) => {
      const response = await call("GET", "/apps", "list apps", {
        query: { host_id: hostId },
      });
      const { apps } = readObject(await readText(response));
      if (!Array.isArray(apps)) return [];
      return apps.filter(isRecord).map((app) => ({
        id: Number(plain(app.app_id)),
        title: String(plain(app.title) ?? ""),
      }));
    },

    pair: async (hostId, signal) => {
      const response = await call("POST", "/pair", "start pairing", {
        json: { host_id: hostId },
        timeoutMs: 0,
        signal,
      });
      const lines = readLines(response);
      const first = await lines.next();
      const pin = first.done
        ? ""
        : String(plain(readObject(first.value).Pin) ?? "");
      if (!pin) {
        response.destroy();
        throw new MoonlightError(
          "refused",
          "Moonlight Web did not give a pairing PIN",
        );
      }
      const result = lines
        .next()
        .then((next) => {
          if (next.done) return false;
          const outcome = JSON.parse(next.value) as unknown;
          return (
            !!outcome && typeof outcome === "object" && "Paired" in outcome
          );
        })
        .catch(() => false);
      return { pin, result };
    },
  };
}

export interface MoonlightStreamOptions {
  hostId: number;
  appId: number;
  bitrate?: number;
  fps?: number;
  transport?: string;
}

/** The page a browser opens, signed in to Moonlight Web with its own cookie. */
export function moonlightStreamUrl(
  baseUrl: string,
  options: MoonlightStreamOptions,
): string {
  const url = new URL(baseUrl);
  url.pathname = `${url.pathname.replace(/(?<!\/)\/+$/, "")}/stream.html`;
  url.search = "";
  url.searchParams.set("hostId", String(options.hostId));
  url.searchParams.set("appId", String(options.appId));
  if (options.bitrate) url.searchParams.set("bitrate", String(options.bitrate));
  if (options.fps) url.searchParams.set("fps", String(options.fps));
  if (options.transport && options.transport !== "auto") {
    url.searchParams.set("dataTransport", options.transport);
  }
  return url.toString();
}
