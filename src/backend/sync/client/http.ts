/**
 * Requests from a desktop to the server it is linked to.
 *
 * The Termix session travels as the jwt cookie rather than an Authorization
 * header, so a proxy in front that uses basic auth can have that header to
 * itself. Proxy headers (a Cloudflare Access service token, a gateway key)
 * are added to every request.
 */

import type { Dispatcher } from "undici";
import { resolveProxyUrl } from "../../network/proxy-agent.js";
import type { BasicAuth, ClientCert, ProxyHeader } from "./link-store.js";

interface RemoteTarget {
  serverUrl: string;
  sessionToken?: string | null;
  customHeaders?: ProxyHeader[];
  basicAuth?: BasicAuth | null;
  allowInvalidCertificate?: boolean;
  clientCert?: ClientCert | null;
}

type RemoteErrorKind =
  /** Could not reach the server at all. */
  | "offline"
  /** TLS failed and the certificate is not allowed. */
  | "tls"
  /** The server wants a client certificate and none was accepted. */
  | "client_cert"
  /** A proxy answered instead of Termix (its login page, a 404 page). */
  | "proxy"
  /** The proxy wants basic auth. */
  | "basic_auth"
  /** Termix refused the session: revoked, expired or signed out. */
  | "signed_out"
  /** Termix answered with an error. */
  | "server";

export class RemoteError extends Error {
  constructor(
    readonly kind: RemoteErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

const TLS_CODES = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "CERT_UNTRUSTED",
]);

const CLIENT_CERT_CODES = new Set([
  "ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED",
  "ERR_SSL_SSLV3_ALERT_BAD_CERTIFICATE",
  "ERR_SSL_TLSV1_ALERT_UNKNOWN_CA",
  "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE",
]);

const dispatchers = new Map<string, Dispatcher>();

async function dispatcherFor(
  target: RemoteTarget,
  proxy: string | null,
): Promise<Dispatcher> {
  const { Agent, ProxyAgent } = await import("undici");
  const { createSocksAgent, isSocksProxyUrl } =
    await import("../../network/socks-agent.js");
  const insecure = !!target.allowInvalidCertificate;
  const cert = target.clientCert;
  const key = `${insecure}|${proxy ?? ""}|${cert ? `${cert.passphrase}|${cert.pfx}` : ""}`;
  let dispatcher = dispatchers.get(key);
  if (!dispatcher) {
    const tls = {
      ...(insecure ? { rejectUnauthorized: false } : {}),
      ...(cert
        ? { pfx: Buffer.from(cert.pfx, "base64"), passphrase: cert.passphrase }
        : {}),
    };
    dispatcher = !proxy
      ? new Agent({ connect: tls })
      : isSocksProxyUrl(proxy)
        ? createSocksAgent(proxy, tls)
        : new ProxyAgent({ uri: proxy, requestTls: tls });
    dispatchers.set(key, dispatcher);
  }
  return dispatcher;
}

/** "https://x.example/termix/" + "/sync/v2/info" keeps the base path. */
export function remoteUrl(serverUrl: string, pathname: string): string {
  return `${serverUrl.replace(/(?<!\/)\/+$/, "")}${pathname}`;
}

export function normalizeServerUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (
    /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) &&
    !/^https?:\/\//i.test(trimmed)
  ) {
    return null;
  }
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    url.search = "";
    return url.toString().replace(/(?<!\/)\/+$/, "");
  } catch {
    return null;
  }
}

export function requestHeaders(target: RemoteTarget): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Electron-App": "true",
    "User-Agent": "Termix-Desktop-Sync",
  };
  for (const header of target.customHeaders ?? []) {
    if (header.name && header.value) headers[header.name] = header.value;
  }
  if (target.basicAuth?.username) {
    headers.Authorization = `Basic ${Buffer.from(
      `${target.basicAuth.username}:${target.basicAuth.password ?? ""}`,
    ).toString("base64")}`;
  }
  if (target.sessionToken) {
    // A login proxy's cookie, set as a proxy header, stays next to the jwt.
    const key =
      Object.keys(headers).find((name) => name.toLowerCase() === "cookie") ??
      "Cookie";
    headers[key] = headers[key]
      ? `${headers[key]}; jwt=${target.sessionToken}`
      : `jwt=${target.sessionToken}`;
  }
  return headers;
}

// A server that requires a client certificate often just drops the
// connection when it gets none, or one it does not accept.
const DROPPED_CODES = new Set(["UND_ERR_SOCKET", "ECONNRESET"]);

function droppedOverTls(code: string, target?: RemoteTarget): boolean {
  // With a session the server was fine before, so there it just went away.
  if (!target || target.sessionToken) return false;
  return DROPPED_CODES.has(code) && target.serverUrl.startsWith("https:");
}

function describeNetworkError(
  error: unknown,
  target?: RemoteTarget,
): RemoteError {
  const cause = (error as { cause?: { code?: string; message?: string } })
    ?.cause;
  const code = cause?.code ?? (error as { code?: string })?.code ?? "";
  if (CLIENT_CERT_CODES.has(code) || droppedOverTls(code, target)) {
    return new RemoteError("client_cert", cause?.message || code);
  }
  if (TLS_CODES.has(code) || /certificate/i.test(cause?.message ?? "")) {
    return new RemoteError("tls", cause?.message || code);
  }
  if ((error as Error)?.name === "AbortError") {
    return new RemoteError("offline", "The server did not answer in time");
  }
  return new RemoteError(
    "offline",
    cause?.message || (error as Error)?.message || "Could not reach the server",
  );
}

interface RemoteRequest {
  method?: string;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Sends a request and returns the raw response, classifying failures. */
export async function remoteFetch(
  target: RemoteTarget,
  pathname: string,
  request: RemoteRequest = {},
) {
  const url = remoteUrl(target.serverUrl, pathname);
  const headers = requestHeaders(target);
  if (request.body !== undefined) headers["Content-Type"] = "application/json";

  const controller = new AbortController();
  const timeout = request.timeoutMs
    ? setTimeout(() => controller.abort(), request.timeoutMs)
    : null;
  request.signal?.addEventListener("abort", () => controller.abort(), {
    once: true,
  });

  const { fetch: undiciFetch } = await import("undici");
  const proxy = await resolveProxyUrl(url);
  let response;
  try {
    response = await undiciFetch(url, {
      method: request.method ?? "GET",
      headers,
      body:
        request.body !== undefined ? JSON.stringify(request.body) : undefined,
      dispatcher: await dispatcherFor(target, proxy),
      signal: controller.signal,
    });
  } catch (error) {
    throw describeNetworkError(error, target);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
  return response;
}

interface RemoteStreamRequest {
  method?: string;
  headers?: Record<string, string>;
  /** A string, a buffer or a Node stream. */
  body?: unknown;
  signal?: AbortSignal;
}

/**
 * Sends a request with the link's proxy headers and certificate rules and a
 * body that may be a stream. The response body is left unread for the caller.
 */
export async function remoteStreamFetch(
  target: RemoteTarget,
  pathname: string,
  request: RemoteStreamRequest = {},
) {
  const url = remoteUrl(target.serverUrl, pathname);
  const headers = { ...request.headers, ...requestHeaders(target) };
  const { fetch: undiciFetch } = await import("undici");
  const proxy = await resolveProxyUrl(url);
  try {
    return await undiciFetch(url, {
      method: request.method ?? "GET",
      headers,
      body: request.body as never,
      duplex: "half",
      dispatcher: await dispatcherFor(target, proxy),
      signal: request.signal,
    } as never);
  } catch (error) {
    throw describeNetworkError(error, target);
  }
}

/**
 * The answer as text. The time limit starts over with every part that arrives,
 * so a slow line may take as long as it needs and a silent one may not.
 */
async function remoteText(
  target: RemoteTarget,
  pathname: string,
  { timeoutMs = 60_000, signal, ...request }: RemoteRequest,
) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  try {
    const response = await remoteFetch(target, pathname, {
      ...request,
      signal: controller.signal,
    });
    const decoder = new TextDecoder();
    let text = "";
    try {
      for await (const part of response.body ?? []) {
        timer.refresh();
        text += decoder.decode(part as Uint8Array, { stream: true });
      }
    } catch (error) {
      throw describeNetworkError(error);
    }
    return { response, text: text + decoder.decode() };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

/** Sends a request and parses a JSON answer from Termix. */
export async function remoteJson<T>(
  target: RemoteTarget,
  pathname: string,
  request: RemoteRequest = {},
): Promise<T> {
  const { response, text } = await remoteText(target, pathname, request);
  const type = response.headers.get("content-type") ?? "";

  if (!type.includes("application/json")) {
    if (
      response.status === 401 &&
      /basic/i.test(response.headers.get("www-authenticate") ?? "")
    ) {
      throw new RemoteError(
        "basic_auth",
        "The server asks for a username and password before Termix",
        401,
      );
    }
    throw new RemoteError(
      "proxy",
      `Something other than Termix answered (${response.status})`,
      response.status,
    );
  }

  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new RemoteError(
      "proxy",
      "The server sent invalid JSON",
      response.status,
    );
  }

  if (response.status === 401) {
    throw new RemoteError(
      "signed_out",
      (data as { error?: string })?.error || "Signed out",
      401,
    );
  }
  if (!response.ok) {
    throw new RemoteError(
      "server",
      (data as { error?: string })?.error || `Server error ${response.status}`,
      response.status,
    );
  }
  return data as T;
}
