/**
 * A frame's requests to its own routes on the server this desktop is linked
 * to, for apiFor("remote"). The shell sends them, so the frame never talks to
 * another site, and they carry a token that server issued for this plugin
 * only, never the desktop's session there.
 */

import { cachedRemoteFrameToken } from "./frame-token";

export interface RemoteFrameRequest {
  method: string;
  /** Path under the plugin's /plugin-api/<id> mount, query allowed. */
  url: string;
  params?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  /** A string, bytes, or form entries. */
  data?: unknown;
  /** "arraybuffer" returns bytes; anything else returns text. */
  responseType?: string;
  timeout?: number;
}

interface RemoteFrameResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  data: string | ArrayBuffer;
}

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
/** Request headers a frame may set. Auth is always the shell's. */
const HEADERS = new Set([
  "accept",
  "content-type",
  "if-match",
  "if-none-match",
  "range",
]);

export class RemoteFrameError extends Error {}

function targetUrl(
  serverUrl: string,
  pluginId: string,
  request: RemoteFrameRequest,
): URL {
  if (typeof request.url !== "string") {
    throw new RemoteFrameError("Bad request path");
  }
  const mount = `/plugin-api/${pluginId}`;
  const path = request.url.startsWith("/") ? request.url : `/${request.url}`;
  const server = new URL(serverUrl);
  const url = new URL(
    `${server.pathname.replace(/\/+$/, "")}${mount}${path}`,
    server,
  );
  const root = `${server.pathname.replace(/\/+$/, "")}${mount}`;
  // ".." and its encoded forms are resolved by now; what is left must stay
  // under this plugin's own mount on the same server.
  if (
    url.origin !== server.origin ||
    (url.pathname !== root && !url.pathname.startsWith(`${root}/`))
  ) {
    throw new RemoteFrameError("A plugin view can only reach its own plugin");
  }
  for (const [key, value] of Object.entries(request.params ?? {})) {
    if (value === undefined || value === null) continue;
    url.searchParams.append(key, String(value));
  }
  return url;
}

function requestBody(data: unknown): BodyInit | undefined {
  if (data === undefined || data === null) return undefined;
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    return data as BodyInit;
  }
  if (data instanceof Blob) return data;
  const form = (data as { form?: unknown }).form;
  if (Array.isArray(form)) {
    const body = new FormData();
    for (const entry of form) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string") continue;
      const [name, value, filename] = entry as [string, unknown, unknown];
      if (value instanceof Blob) {
        // A picked file keeps its path on disk across the frame boundary, and
        // this renderer may not read it, so fetch would stream the upload,
        // which needs HTTP/2. A slice is the same bytes without the path.
        body.append(
          name,
          value.slice(0, value.size, value.type),
          typeof filename === "string" ? filename : (value as File).name,
        );
      } else {
        body.append(name, String(value));
      }
    }
    return body;
  }
  throw new RemoteFrameError("Unsupported request body");
}

function requestHeaders(
  request: RemoteFrameRequest,
  token: string,
  form: boolean,
): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers ?? {})) {
    const name = key.toLowerCase();
    if (!HEADERS.has(name) || typeof value !== "string") continue;
    // fetch sets the multipart boundary itself.
    if (form && name === "content-type") continue;
    headers.set(name, value);
  }
  headers.set("X-Electron-App", "true");
  headers.set("Authorization", `Bearer ${token}`);
  return headers;
}

/** Sends one frame request to the linked server. */
export async function remoteFrameRequest(
  pluginId: string,
  request: RemoteFrameRequest,
): Promise<RemoteFrameResponse> {
  if (!request || typeof request !== "object") {
    throw new RemoteFrameError("Bad request");
  }
  const method = String(request.method ?? "GET").toUpperCase();
  if (!METHODS.has(method)) throw new RemoteFrameError("Bad request method");
  const body = requestBody(request.data);
  const form = body instanceof FormData;

  for (const fresh of [false, true]) {
    const remote = await cachedRemoteFrameToken(pluginId, fresh);
    if (!remote) {
      throw new RemoteFrameError("This desktop is not linked to a server");
    }
    const url = targetUrl(remote.serverUrl, pluginId, request);
    const timeout = Number(request.timeout) || 0;
    const response = await fetch(url.toString(), {
      method,
      headers: requestHeaders(request, remote.token, form),
      body: method === "GET" || method === "HEAD" ? undefined : body,
      credentials: "omit",
      redirect: "error",
      signal: timeout > 0 ? AbortSignal.timeout(timeout) : undefined,
    });
    // A token the server no longer takes (it restarted, or the link was
    // renewed) is asked for again once.
    if (response.status === 401 && !fresh) continue;
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    return {
      status: response.status,
      statusText: response.statusText,
      headers,
      data:
        request.responseType === "arraybuffer"
          ? await response.arrayBuffer()
          : await response.text(),
    };
  }
  throw new RemoteFrameError("The linked server refused the request");
}
