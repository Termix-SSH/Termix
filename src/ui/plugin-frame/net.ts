/**
 * The frame's network. Requests to the plugin's own routes go straight to the
 * server with the frame token. Anything else on the server (core reads the
 * UI kit makes) goes to the shell, which checks it against a short list and
 * sends it with the user's login. Nothing else is reachable.
 */

import type { WebSocketConnectionTarget } from "@/api/connection-origin";
import { isElectron } from "@/lib/electron";
import { websocketAuthProtocols } from "@/lib/ws-auth";

export interface CoreResponse {
  status: number;
  headers: Record<string, string>;
  body: ArrayBuffer | null;
}

interface FrameNetOptions {
  pluginId: string;
  /** Server root as the frame reaches it, like https://host/base. */
  baseUrl: string;
  /** Null on a guest page: the request then goes without one. */
  token: () => Promise<string | null>;
  /** Sends a core request through the shell. */
  coreRequest: (request: {
    method: string;
    path: string;
    headers: Record<string, string>;
    body: ArrayBuffer | null;
  }) => Promise<CoreResponse>;
  realFetch: typeof fetch;
}

type RouteKind = "own-api" | "own-asset" | "core" | "blocked";

interface ResolvedRoute {
  kind: RouteKind;
  /** Path under the server root, for core requests. */
  path: string;
  /** Full URL, for direct requests. */
  url: string;
}

const esc = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where a URL the frame asked for really goes. */
export function resolveRoute(
  input: string,
  pluginId: string,
  baseUrl: string,
): ResolvedRoute {
  const base = new URL(baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  let target: URL;
  try {
    target = new URL(input, base);
  } catch {
    return { kind: "blocked", path: "", url: input };
  }
  if (target.origin !== base.origin || target.username || target.password) {
    return { kind: "blocked", path: "", url: target.href };
  }
  if (/%2f|%5c|%2e/i.test(target.pathname) || target.pathname.includes("\\")) {
    return { kind: "blocked", path: "", url: target.href };
  }
  const prefix = base.pathname.replace(/\/+$/, "");
  let path = target.pathname;
  // Core code in the frame builds URLs from the server root, without the
  // base path the server may sit under.
  if (prefix && (path === prefix || path.startsWith(`${prefix}/`))) {
    path = path.slice(prefix.length) || "/";
  }
  if (path.split("/").some((part) => part === "." || part === "..")) {
    return { kind: "blocked", path: "", url: target.href };
  }
  const url = `${base.origin}${prefix}${path}${target.search}`;
  const id = esc(pluginId);
  if (new RegExp(`^/plugin-api/${id}(/|$)`).test(path)) {
    return { kind: "own-api", path, url };
  }
  if (new RegExp(`^/plugin-assets/${id}/`).test(path)) {
    return { kind: "own-asset", path, url };
  }
  return { kind: "core", path: `${path}${target.search}`, url };
}

function headersOf(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, name) => {
    out[name] = value;
  });
  return out;
}

export function createFrameFetch(options: FrameNetOptions): typeof fetch {
  return async (input, init) => {
    const href =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (/^(data|blob):/i.test(href)) return options.realFetch(input, init);
    const route = resolveRoute(href, options.pluginId, options.baseUrl);
    const request =
      input instanceof Request && !init ? input : new Request(route.url, init);

    if (route.kind === "own-api") {
      const headers = new Headers(request.headers);
      const token = await options.token();
      if (token) headers.set("Authorization", `Bearer ${token}`);
      return options.realFetch(route.url, {
        method: request.method,
        headers,
        body:
          request.method === "GET" || request.method === "HEAD"
            ? undefined
            : await request.arrayBuffer(),
        signal: init?.signal ?? request.signal,
        credentials: "omit",
        cache: init?.cache,
        redirect: "follow",
      });
    }
    if (route.kind === "own-asset") {
      return options.realFetch(route.url, {
        method: "GET",
        credentials: "omit",
        signal: init?.signal ?? request.signal,
      });
    }
    if (route.kind === "blocked") {
      throw new TypeError("This address is not reachable from a plugin view");
    }
    const body =
      request.method === "GET" || request.method === "HEAD"
        ? null
        : await request.arrayBuffer();
    const response = await options.coreRequest({
      method: request.method,
      path: route.path,
      headers: headersOf(request.headers),
      body: body && body.byteLength > 0 ? body : null,
    });
    const nullBody = response.status === 204 || response.status === 304;
    return new Response(nullBody ? null : response.body, {
      status: response.status,
      headers: response.headers,
    });
  };
}

/** An XMLHttpRequest that runs on the frame's fetch, for axios. */
export function createFrameXhr(
  frameFetch: typeof fetch,
): typeof XMLHttpRequest {
  class FrameXhr extends EventTarget {
    static readonly UNSENT = 0;
    static readonly OPENED = 1;
    static readonly HEADERS_RECEIVED = 2;
    static readonly LOADING = 3;
    static readonly DONE = 4;
    readonly UNSENT = 0;
    readonly OPENED = 1;
    readonly HEADERS_RECEIVED = 2;
    readonly LOADING = 3;
    readonly DONE = 4;

    readyState = 0;
    status = 0;
    statusText = "";
    responseType: XMLHttpRequestResponseType = "";
    response: unknown = null;
    responseText = "";
    responseURL = "";
    timeout = 0;
    withCredentials = false;
    upload = new EventTarget();

    onreadystatechange: ((event: Event) => void) | null = null;
    onload: ((event: Event) => void) | null = null;
    onloadend: ((event: Event) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    onabort: ((event: Event) => void) | null = null;
    ontimeout: ((event: Event) => void) | null = null;

    private method = "GET";
    private url = "";
    private headers = new Headers();
    private responseHeaders: Record<string, string> = {};
    private controller: AbortController | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;

    open(method: string, url: string | URL): void {
      this.method = method.toUpperCase();
      this.url = String(url);
      this.headers = new Headers();
      this.setState(1);
    }

    setRequestHeader(name: string, value: string): void {
      this.headers.set(name, value);
    }

    getResponseHeader(name: string): string | null {
      return this.responseHeaders[name.toLowerCase()] ?? null;
    }

    getAllResponseHeaders(): string {
      return Object.entries(this.responseHeaders)
        .map(([name, value]) => `${name}: ${value}`)
        .join("\r\n");
    }

    overrideMimeType(): void {}

    send(body?: Document | XMLHttpRequestBodyInit | null): void {
      const controller = new AbortController();
      this.controller = controller;
      if (this.timeout > 0) {
        this.timer = setTimeout(() => {
          controller.abort();
          this.finish("timeout");
        }, this.timeout);
      }
      frameFetch(this.url, {
        method: this.method,
        headers: this.headers,
        body:
          this.method === "GET" || this.method === "HEAD"
            ? undefined
            : (body as BodyInit | null | undefined),
        signal: controller.signal,
      })
        .then(async (response) => {
          if (this.controller !== controller) return;
          this.status = response.status;
          this.statusText = response.statusText;
          this.responseURL = this.url;
          this.responseHeaders = headersOf(response.headers);
          this.setState(2);
          this.setState(3);
          const buffer = await response.arrayBuffer();
          if (this.controller !== controller) return;
          const text = () => new TextDecoder().decode(buffer);
          if (this.responseType === "arraybuffer") this.response = buffer;
          else if (this.responseType === "blob") {
            this.response = new Blob([buffer], {
              type: response.headers.get("content-type") ?? "",
            });
          } else if (this.responseType === "json") {
            try {
              this.response = JSON.parse(text());
            } catch {
              this.response = null;
            }
          } else {
            this.responseText = text();
            this.response = this.responseText;
          }
          this.finish("load");
        })
        // Also when the connection drops halfway through the answer.
        .catch(() => {
          if (this.controller === controller) this.finish("error");
        });
    }

    abort(): void {
      if (!this.controller) return;
      this.controller.abort();
      this.finish("abort");
    }

    private setState(state: number) {
      this.readyState = state;
      this.fire("readystatechange");
    }

    private finish(kind: "load" | "error" | "abort" | "timeout") {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.controller = null;
      if (kind !== "load") this.status = 0;
      this.setState(4);
      this.fire(kind);
      this.fire("loadend");
    }

    private fire(type: string) {
      const event = new Event(type);
      this.dispatchEvent(event);
      const handler = (this as unknown as Record<string, unknown>)[`on${type}`];
      if (typeof handler === "function") handler.call(this, event);
    }
  }
  return FrameXhr as unknown as typeof XMLHttpRequest;
}

const FRAME_TOKEN_QUERY_PARAM = "_frameToken";

interface FrameIframeAuthOptions {
  pluginId: string;
  baseUrl: string;
  token: () => Promise<string | null>;
  /** Synchronous fast path when a non-expiring token is already cached. */
  peekToken?: () => string | null;
}

function appendFrameToken(url: string, token: string, hash: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set(FRAME_TOKEN_QUERY_PARAM, token);
  parsed.hash = hash;
  return parsed.toString();
}

function extractHash(input: string, baseUrl: string): string {
  try {
    return new URL(input, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`).hash;
  } catch {
    return "";
  }
}

/**
 * Sandboxed plugin frames have an opaque origin and cannot send cookies or
 * Authorization headers on nested iframe navigations. Intercepts iframe `src`
 * writes targeting the plugin's own `/plugin-api/<id>/` routes and attaches
 * the plugin-scoped frame token as `_frameToken`.
 */
export function installFrameIframeAuth(
  options: FrameIframeAuthOptions,
): () => void {
  if (typeof HTMLIFrameElement === "undefined") return () => {};

  const proto = HTMLIFrameElement.prototype;
  const srcDesc = Object.getOwnPropertyDescriptor(proto, "src");
  const origSetAttribute = proto.setAttribute;
  const writeSeq = new WeakMap<HTMLIFrameElement, number>();

  const applySrc = (
    el: HTMLIFrameElement,
    raw: string,
    write: (value: string) => void,
  ): void => {
    const seq = (writeSeq.get(el) ?? 0) + 1;
    writeSeq.set(el, seq);

    const trimmed = raw.trim();
    if (!trimmed || /^(about|data|blob|javascript):/i.test(trimmed)) {
      write(raw);
      return;
    }

    const route = resolveRoute(trimmed, options.pluginId, options.baseUrl);
    if (route.kind !== "own-api") {
      write(raw);
      return;
    }

    const parsed = new URL(route.url);
    if (parsed.searchParams.has(FRAME_TOKEN_QUERY_PARAM)) {
      write(raw);
      return;
    }

    const hash = extractHash(trimmed, options.baseUrl);
    const cached = options.peekToken?.() ?? null;
    if (cached) {
      write(appendFrameToken(route.url, cached, hash));
      return;
    }

    void options.token().then(
      (fresh) => {
        if (writeSeq.get(el) !== seq) return;
        write(fresh ? appendFrameToken(route.url, fresh, hash) : route.url);
      },
      () => {
        if (writeSeq.get(el) !== seq) return;
        write(route.url);
      },
    );
  };

  if (srcDesc?.set) {
    Object.defineProperty(proto, "src", {
      configurable: true,
      enumerable: srcDesc.enumerable,
      get: srcDesc.get,
      set(this: HTMLIFrameElement, value: string) {
        applySrc(this, String(value), (next) => srcDesc.set!.call(this, next));
      },
    });
  }

  proto.setAttribute = function (
    this: HTMLIFrameElement,
    name: string,
    value: string,
  ) {
    if (name.toLowerCase() === "src") {
      applySrc(this, String(value), (next) =>
        origSetAttribute.call(this, name, next),
      );
      return;
    }
    origSetAttribute.call(this, name, value);
  };

  return () => {
    if (srcDesc) Object.defineProperty(proto, "src", srcDesc);
    proto.setAttribute = origSetAttribute;
  };
}

interface FrameWsOptions {
  pluginId: string;
  /** Server root as the frame reaches it, like https://host/base. */
  baseUrl: string;
  /** Null on a guest page: the socket then goes without one. */
  token: () => Promise<string | null>;
  /** The same socket on the linked server, which only the shell knows. */
  remote: (path: string) => Promise<WebSocketConnectionTarget | null>;
}

/**
 * The frame's WebSocket URLs: the plugin's own sockets on the server the frame
 * came from, or, on the desktop app for a host whose connection origin is
 * "remote", the same socket on the linked server.
 */
export function createFrameWsUrl(options: FrameWsOptions) {
  const root = options.baseUrl.replace(/^http/, "ws").replace(/\/+$/, "");
  return async (
    path: string,
    socket?: { origin?: unknown },
  ): Promise<WebSocketConnectionTarget | null> => {
    if (socket?.origin === "remote" && isElectron()) {
      return options.remote(path);
    }
    return {
      url: `${root}/plugin-ws/${options.pluginId}${path.startsWith("/") ? path : `/${path}`}`,
      protocols: websocketAuthProtocols(await options.token()),
    };
  };
}
