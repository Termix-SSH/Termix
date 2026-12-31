import { runAsActor } from "../../../plugins/actor.js";
import {
  createPageHttpProxy,
  createPageSocketProxy,
  type PageUpstream,
} from "../../../http/page-proxy/forward.js";
import type {
  PageTicket,
  PageTickets,
} from "../../../http/page-proxy/tickets.js";
import { type FeatureLogger } from "../../shared/logger.js";
import type { MoonlightClient } from "./client.js";
import type { FeatureContext } from "../../types.js";

/**
 * Moonlight Web's stream page through Termix, so a tab can frame it: its own
 * login cookie is SameSite=Strict and would not survive a frame. Termix signs
 * in with the saved login, and the browser never sees that session.
 *
 * Only the stream page, its files and the calls it makes are passed on, and
 * only for the PC the ticket was launched for.
 */

export const PAGE_PATH = "/moonlight/web";
const HTTP_PREFIX = `/plugin-api/remote-desktop${PAGE_PATH}`;
const WS_PREFIX = `/plugin-ws/remote-desktop${PAGE_PATH}`;
const OFFER = "/api/host/stream/webrtc";
const STREAM_SOCKET = "/api/host/stream/web_socket";
export const SOCKET_PATH = `${PAGE_PATH}${STREAM_SOCKET}`;

/** What one launch may stream. */
export interface MoonlightTarget {
  /** The host in Termix. */
  hostId: number;
  /** The PC in Moonlight Web. */
  pcId: number;
  /** Calls for a running stream, which Moonlight Web names in its answer. */
  streams: Set<string>;
}

const FILE =
  /^\/(?!admin|index)[\w.-]+\.(?:html|js|mjs|wasm|css|svg|png|ico|json|woff2?|ttf|map)$/;
const RESOURCE = /^\/resources\/[\w./-]+$/;

export function allowedRequest(
  target: MoonlightTarget,
  method: string,
  path: string,
): boolean {
  if (method === "GET") {
    if (path === "/api/authenticate" || path === "/api/role") return true;
    if (path === OFFER) return true;
    return (FILE.test(path) || RESOURCE.test(path)) && !path.includes("..");
  }
  if (method === "POST") return path === OFFER;
  if (method === "PATCH" || method === "DELETE") {
    return target.streams.has(path);
  }
  return false;
}

/** The PC a WebRTC offer names, from its x-moonlight-host-id line. */
export function offerPcId(sdp: string): number | null {
  const ids = [...sdp.matchAll(/^a=x-moonlight-host-id:(.*)$/gm)];
  if (ids.length !== 1) return null;
  const text = ids[0][1].trim();
  return /^\d{1,15}$/.test(text) ? Number(text) : null;
}

/** The PC the socket's first message names: {"Request":{"host_id":..}}. */
export function socketPcId(text: string): number | null {
  try {
    const message = JSON.parse(text) as { Request?: { host_id?: unknown } };
    const id = message?.Request?.host_id;
    return typeof id === "number" && Number.isSafeInteger(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * Stands in for Moonlight Web's config.js, which its page loads first. It
 * finds its prefix from its own address, since Termix can be under a path.
 * The page is sandboxed, so it also gets storage in memory, calls without
 * cookies and workers it can start, and its socket goes to /plugin-ws.
 */
export function configScript(ticket: string): string {
  const http = JSON.stringify(HTTP_PREFIX);
  const ws = JSON.stringify(WS_PREFIX);
  const id = JSON.stringify(ticket);
  return `(function () {
  var path = location.pathname;
  var at = path.lastIndexOf(${http});
  var root = at < 0 ? ${http} : path.slice(0, at + ${http}.length);
  var prefix = root + "/" + ${id};
  window.__CONFIG_JS__ = { path_prefix: prefix };
  try {
    window.localStorage.getItem("mlSettings");
  } catch (e) {
    var memory = {};
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: function (key) { return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null; },
        setItem: function (key, value) { memory[key] = String(value); },
        removeItem: function (key) { delete memory[key]; },
        clear: function () { memory = {}; },
      },
    });
  }
  // A sandboxed page can't start a worker from an address, but a worker made
  // from a blob can load that script.
  var NativeWorker = window.Worker;
  if (NativeWorker && window.Blob && window.URL && URL.createObjectURL) {
    window.Worker = function (url, options) {
      var href = new URL(String(url), location.href);
      if (href.origin !== location.origin || (options && options.type === "module")) {
        return new NativeWorker(url, options);
      }
      var boot = new Blob(["importScripts(" + JSON.stringify(href.href) + ");"], { type: "text/javascript" });
      return new NativeWorker(URL.createObjectURL(boot), options);
    };
    window.Worker.prototype = NativeWorker.prototype;
  }
  // Asking throws where the frame has no gamepad access.
  var nav = window.navigator;
  if (nav && nav.getGamepads) {
    var nativeGamepads = nav.getGamepads.bind(nav);
    nav.getGamepads = function () {
      try {
        return nativeGamepads();
      } catch (e) {
        return [];
      }
    };
  }
  var nativeFetch = window.fetch;
  if (nativeFetch) {
    window.fetch = function (input, init) {
      if (init && init.credentials === "include") {
        init = Object.assign({}, init, { credentials: "same-origin" });
      }
      // Termix answers OPTIONS itself, so the page's one real use of it, the
      // list of ICE servers, goes as a GET.
      if (init && init.method === "OPTIONS") {
        init = Object.assign({}, init, { method: "GET" });
      }
      return nativeFetch.call(window, input, init);
    };
  }
  // Moonlight Web asks for H.264 only by default. Auto offers every codec
  // this browser can play.
  try {
    var saved = JSON.parse(window.localStorage.getItem("mlSettings") || "null");
    if (!saved || typeof saved !== "object") saved = {};
    if (!saved.videoCodec) {
      saved.videoCodec = "auto";
      window.localStorage.setItem("mlSettings", JSON.stringify(saved));
    }
  } catch (e) {}
  var socketPrefix = root.slice(0, root.length - ${http}.length) + ${ws};
  var Native = window.WebSocket;
  var origin = location.origin.replace(/^http/, "ws");
  var from = origin + prefix + "/";
  var to = origin + socketPrefix + "/";
  function Moved(url, protocols) {
    var target = typeof url === "string" && url.indexOf(from) === 0
      ? to + url.slice(from.length) + (url.indexOf("?") < 0 ? "?" : "&") + "ticket=" + encodeURIComponent(${id})
      : url;
    return protocols === undefined ? new Native(target) : new Native(target, protocols);
  }
  Moved.prototype = Native.prototype;
  Moved.CONNECTING = 0;
  Moved.OPEN = 1;
  Moved.CLOSING = 2;
  Moved.CLOSED = 3;
  window.WebSocket = Moved;
})();
`;
}

interface StreamPageDeps {
  ctx: FeatureContext;
  log: FeatureLogger;
  client: MoonlightClient;
  tickets: PageTickets<MoonlightTarget>;
  enabled: () => Promise<boolean>;
}

export function createStreamPage(deps: StreamPageDeps) {
  const base = {
    tickets: deps.tickets,
    mayOpen: async ({ userId, target }: PageTicket<MoonlightTarget>) => {
      if (!(await deps.enabled())) return false;
      if (!(await deps.ctx.rbac.hasFor(userId, "sessions"))) return false;
      const access = await runAsActor(userId, "request", () =>
        deps.ctx.hosts.checkAccess(target.hostId, "connect"),
      );
      return access.hasAccess;
    },
    upstream: async (): Promise<PageUpstream> => {
      const { config, token } = await deps.client.session();
      return {
        url: config.url,
        headers: { cookie: `mlSession=${token}` },
        ignoreCert: config.ignoreCert,
      };
    },
    onRefused: (reason: string) =>
      deps.log.warn(`Moonlight stream refused: ${reason}`, {
        operation: "moonlight_proxy",
      }),
  };
  return {
    http: createPageHttpProxy<MoonlightTarget>({
      ...base,
      allow: (ticket, method, path) =>
        allowedRequest(ticket.target, method, path),
      serve: (ticket, path) =>
        path === "/config.js"
          ? {
              type: "text/javascript; charset=utf-8",
              body: configScript(ticket.id),
            }
          : null,
      checkBody: (ticket, method, _path, body) =>
        method !== "POST" ||
        offerPcId(body.toString("utf8")) === ticket.target.pcId,
      methodFor: (method, path) =>
        method === "GET" && path === OFFER ? "OPTIONS" : method,
      onLocation: (ticket, path) => {
        if (path.startsWith(`${OFFER}/`)) ticket.target.streams.add(path);
      },
      signInAgain: () => deps.client.forget(),
    }),
    socket: createPageSocketProxy<MoonlightTarget>({
      ...base,
      path: STREAM_SOCKET,
      checkFirst: (ticket, message) =>
        socketPcId(message) === ticket.target.pcId,
    }),
  };
}
