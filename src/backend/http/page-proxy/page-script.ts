import type { SharedStore } from "./site-state.js";

/** What the script in a proxied page needs to know. */
export interface PageScriptConfig {
  /** The path everything of this site is under, ticket included. */
  prefix: string;
  /** The path of the site's sockets, and the ticket they carry. */
  socket: string;
  ticket: string;
  /** The hosts this site may call itself, like 127.0.0.1:8080. */
  own: string[];
  cookie: string;
  local: SharedStore;
  session: SharedStore;
}

/** The header a page's own headers travel in, since CORS allows only a few. */
export const PAGE_HEADERS = "x-termix-page-headers";
/** Set on an answer that changed the site's cookies. */
export const PAGE_NOTE = "x-termix-page";
/** Termix's own paths under a ticket. */
export const OWN_PATH = "/__termix/";

/**
 * Runs first in every page of a proxied site. The page sits under a ticket
 * path in a sandbox, so it has no cookies, no storage and the wrong address.
 * This gives it back what most sites use: the address it expects, cookies and
 * storage kept on the server, and requests that go through the ticket.
 */
const SCRIPT = String.raw`(function (c) {
  "use strict";
  var w = window, d = document, l = w.location, h = w.history;
  var P = c.prefix, ORIGIN = l.protocol + "//" + l.host, OWN = ${JSON.stringify(OWN_PATH)};
  var nativeFetch = w.fetch, NativeXhr = w.XMLHttpRequest;
  if (d.currentScript) d.currentScript.remove();

  function tell(message) {
    if (w.parent === w) return;
    try { w.parent.postMessage(message, "*"); } catch (e) {}
  }
  function attempt(fn) { try { return fn(); } catch (e) { return undefined; } }
  function under(path) { return path === P || path.indexOf(P + "/") === 0; }
  function strip(path) { return under(path) ? path.slice(P.length) || "/" : path; }
  function parse(url) { return attempt(function () { return new URL(String(url), d.baseURI); }); }
  function isOwn(x) { return x.host === l.host || c.own.indexOf(x.host) >= 0; }

  // An address as the page means it, as one that goes through Termix.
  function fix(url) {
    if (url === null || url === undefined) return url;
    var text = String(url);
    if (!text || text.charAt(0) === "#") return text;
    var x = parse(text);
    if (!x || !/^(https?|wss?):$/.test(x.protocol) || !isOwn(x)) return text;
    if (x.host === l.host && under(x.pathname)) return text;
    return ORIGIN + P + x.pathname + x.search + x.hash;
  }
  function fixSet(value) {
    return String(value).replace(/(^|,)(\s*)(\S+)/g, function (m, a, b, url) { return a + b + fix(url); });
  }
  function fixHtml(html) {
    return String(html).replace(/<[a-z][^>]*>/gi, function (tag) {
      return tag.replace(/(\s(?:src|href|action|formaction|poster|data)\s*=\s*["']?)(\/(?!\/)[^"'\s>]*)/gi, function (m, a, url) {
        return a + (under(url) ? url : P + url);
      });
    });
  }

  // The page sees the address it has on its own server. Links and files still
  // go through the ticket, which the base element holds.
  function base() { return d.querySelector("base[data-termix]"); }
  var setAttribute = w.Element.prototype.setAttribute;
  var getAttribute = w.Element.prototype.getAttribute;
  var replaceState = h.replaceState.bind(h), pushState = h.pushState.bind(h);
  function here() { return P + strip(l.pathname) + l.search; }
  function rebase() { var b = base(); if (b) setAttribute.call(b, "href", here()); }
  function settle() {
    if (under(l.pathname)) attempt(function () { replaceState(h.state, "", strip(l.pathname) + l.search + l.hash); });
  }
  settle();
  // The browser loads a page again from the address in its history.
  w.addEventListener("beforeunload", function () {
    attempt(function () { replaceState(h.state, "", here() + l.hash); });
    setTimeout(settle, 1500);
  });
  function moved(native) {
    return function (state, title, url) {
      if (url === null || url === undefined) return native(state, title);
      var x = parse(url);
      native(state, title, x && x.host === l.host ? strip(x.pathname) + x.search + x.hash : url);
      rebase();
      tell({ termixPage: "path", path: l.pathname + l.search });
    };
  }
  h.pushState = moved(pushState);
  h.replaceState = moved(replaceState);
  w.addEventListener("popstate", function () { settle(); rebase(); }, true);

  function go(url, replace) {
    var text = String(url);
    if (text.charAt(0) === "#") { l.hash = text; return; }
    var to = text ? fix(text) : ORIGIN + here();
    if (replace) l.replace(to); else l.href = to;
  }
  w.__termixAt = {
    get href() { return l.href; },
    set href(url) { go(url); },
    assign: function (url) { go(url); },
    replace: function (url) { go(url, true); },
    reload: function () { l.replace(ORIGIN + here()); }
  };

  // Cookies stay on the server. A call to Termix's own path keeps them right.
  var cookie = c.cookie, stale = false;
  function cookies(method, body) {
    var xhr = new NativeXhr();
    open.call(xhr, method, P + OWN + "cookie?path=" + encodeURIComponent(l.pathname), false);
    send.call(xhr, body);
    if (xhr.status === 200) { cookie = xhr.responseText; stale = false; }
  }
  attempt(function () {
    Object.defineProperty(d, "cookie", {
      configurable: true,
      get: function () { if (stale) attempt(function () { cookies("GET"); }); return cookie; },
      set: function (value) { attempt(function () { cookies("POST", String(value)); }); }
    });
  });
  function noted(value) { if (value) stale = true; }

  function storage(kind, start) {
    var data = Object.assign(Object.create(null), start), changes = {}, waiting = false;
    function has(key) { return key in data; }
    function save(key) {
      changes[key] = has(key) ? data[key] : null;
      if (waiting) return;
      waiting = true;
      Promise.resolve().then(function () {
        waiting = false;
        var body = JSON.stringify(changes);
        changes = {};
        nativeFetch.call(w, P + OWN + kind, { method: "POST", body: body, credentials: "omit", keepalive: body.length < 30000 }).catch(function () {});
      });
    }
    var api = {
      getItem: function (key) { key = String(key); return has(key) ? data[key] : null; },
      setItem: function (key, value) { key = String(key); data[key] = String(value); save(key); },
      removeItem: function (key) { key = String(key); if (has(key)) { delete data[key]; save(key); } },
      clear: function () { Object.keys(data).forEach(api.removeItem); },
      key: function (index) { var key = Object.keys(data)[index]; return key === undefined ? null : key; }
    };
    return new Proxy({}, {
      get: function (_, key) {
        if (typeof key === "symbol") return undefined;
        if (key === "length") return Object.keys(data).length;
        return key in api ? api[key] : data[key];
      },
      set: function (_, key, value) { api.setItem(key, value); return true; },
      has: function (_, key) { return key in api || key in data; },
      deleteProperty: function (_, key) { api.removeItem(key); return true; },
      ownKeys: function () { return Object.keys(data); },
      getOwnPropertyDescriptor: function (_, key) {
        return has(key) ? { value: data[key], writable: true, enumerable: true, configurable: true } : undefined;
      }
    });
  }
  [["localStorage", "local"], ["sessionStorage", "session"]].forEach(function (pair) {
    var value = storage(pair[1], c[pair[1]]);
    attempt(function () { Object.defineProperty(w, pair[0], { configurable: true, get: function () { return value; } }); });
  });

  // The page's own headers go in one, and Termix unpacks them.
  var PLAIN = /^(accept|accept-language|content-language|content-type)$/i;
  function pack(headers) {
    var out = new Headers(), own = {}, any = false;
    new Headers(headers).forEach(function (value, name) {
      if (PLAIN.test(name)) out.set(name, value);
      else { own[name] = value; any = true; }
    });
    if (any) out.set(${JSON.stringify(PAGE_HEADERS)}, encodeURIComponent(JSON.stringify(own)));
    return out;
  }
  function init(options) {
    var out = Object.assign({}, options);
    out.credentials = "omit";
    if (out.mode === "same-origin" || out.mode === "navigate") out.mode = "cors";
    if (out.headers) out.headers = pack(out.headers);
    return out;
  }
  function wrap(name, change) {
    var Native = w[name];
    if (!Native) return;
    w[name] = new Proxy(Native, {
      construct: function (target, args, as) { return Reflect.construct(target, change(args.slice()), as === w[name] ? target : as); }
    });
  }
  var NativeRequest = w.Request;
  wrap("Request", function (args) {
    if (!(args[0] instanceof NativeRequest)) return [fix(args[0]), init(args[1])];
    return args[1] ? [args[0], init(args[1])] : args;
  });
  w.fetch = function (input, options) {
    var sent = input instanceof NativeRequest
      ? nativeFetch.call(w, input, options ? init(options) : undefined)
      : nativeFetch.call(w, fix(input), init(options));
    return sent.then(function (answer) { noted(answer.headers.get(${JSON.stringify(PAGE_NOTE)})); return answer; });
  };

  var X = NativeXhr.prototype, open = X.open, send = X.send, setHeader = X.setRequestHeader;
  var sent = new WeakMap();
  X.open = function (method, url, async, user, password) {
    var headers = {};
    if (user) headers.authorization = "Basic " + btoa(user + ":" + (password || ""));
    if (!sent.has(this)) {
      this.addEventListener("readystatechange", function () {
        if (this.readyState === 2) noted(this.getResponseHeader(${JSON.stringify(PAGE_NOTE)}));
      });
    }
    sent.set(this, headers);
    return open.call(this, method, fix(url), async === undefined ? true : !!async);
  };
  X.setRequestHeader = function (name, value) {
    var headers = sent.get(this);
    if (!headers || PLAIN.test(name)) return setHeader.call(this, name, value);
    name = String(name).toLowerCase();
    headers[name] = name in headers ? headers[name] + ", " + value : String(value);
  };
  X.send = function (body) {
    var headers = sent.get(this);
    this.withCredentials = false;
    if (headers && Object.keys(headers).length) {
      setHeader.call(this, ${JSON.stringify(PAGE_HEADERS)}, encodeURIComponent(JSON.stringify(headers)));
    }
    return send.call(this, body);
  };

  wrap("EventSource", function (args) { return [fix(args[0])]; });
  wrap("WebSocket", function (args) {
    var x = parse(args[0]);
    if (x && isOwn(x)) {
      args[0] = ORIGIN.replace(/^http/, "ws") + c.socket + "?ticket=" + encodeURIComponent(c.ticket) +
        "&path=" + encodeURIComponent(strip(x.pathname) + x.search);
    }
    return args;
  });
  // A sandboxed page can't start a worker from an address, but one made from a
  // blob can load that script.
  wrap("Worker", function (args) {
    var x = parse(fix(args[0]));
    if (!x || !/^https?:$/.test(x.protocol)) return args;
    var url = JSON.stringify(x.href);
    var code = args[1] && args[1].type === "module" ? "import " + url + ";" : "importScripts(" + url + ");";
    args[0] = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    return args;
  });
  var beacon = w.navigator.sendBeacon;
  if (beacon) w.navigator.sendBeacon = function (url, body) { return beacon.call(w.navigator, fix(url), body); };
  attempt(function () {
    Object.defineProperty(w.navigator, "serviceWorker", { configurable: true, value: {
      controller: null,
      ready: new Promise(function () {}),
      register: function () { return Promise.reject(new Error("Not available here")); },
      getRegistration: function () { return Promise.resolve(undefined); },
      getRegistrations: function () { return Promise.resolve([]); },
      addEventListener: function () {},
      removeEventListener: function () {}
    } });
  });

  // Addresses the page's scripts put on elements.
  [
    ["Image", "src"], ["Script", "src"], ["Link", "href"], ["Anchor", "href"], ["Area", "href"],
    ["IFrame", "src"], ["Frame", "src"], ["Form", "action"], ["Source", "src"], ["Media", "src"],
    ["Track", "src"], ["Input", "src"], ["Input", "formAction"], ["Button", "formAction"],
    ["Embed", "src"], ["Object", "data"], ["Video", "poster"]
  ].forEach(function (pair) {
    var type = w["HTML" + pair[0] + "Element"];
    var native = type && Object.getOwnPropertyDescriptor(type.prototype, pair[1]);
    if (!native || !native.set) return;
    Object.defineProperty(type.prototype, pair[1], {
      configurable: true, enumerable: true, get: native.get,
      set: function (value) { native.set.call(this, fix(value)); }
    });
  });
  var ADDRESS = /^(src|href|action|formaction|poster|data|xlink:href)$/i;
  function attribute(name, value) {
    if (ADDRESS.test(name)) return fix(value);
    return /^(srcset|imagesrcset)$/i.test(name) ? fixSet(value) : value;
  }
  w.Element.prototype.setAttribute = function (name, value) { return setAttribute.call(this, name, attribute(name, value)); };
  var setNs = w.Element.prototype.setAttributeNS;
  w.Element.prototype.setAttributeNS = function (ns, name, value) { return setNs.call(this, ns, name, attribute(name, value)); };
  // Routers read their root from the base element.
  w.Element.prototype.getAttribute = function (name) {
    var value = getAttribute.call(this, name);
    if (this.tagName !== "BASE" || String(name).toLowerCase() !== "href" || !value) return value;
    return this === base() ? "/" : strip(value);
  };
  var baseHref = Object.getOwnPropertyDescriptor(w.HTMLBaseElement.prototype, "href");
  Object.defineProperty(w.HTMLBaseElement.prototype, "href", {
    configurable: true, enumerable: true, set: baseHref.set,
    get: function () {
      if (this === base()) return ORIGIN + "/";
      var value = baseHref.get.call(this), x = parse(value);
      return x && x.host === l.host ? ORIGIN + strip(x.pathname) + x.search : value;
    }
  });
  [[w.Element.prototype, "innerHTML"], [w.Element.prototype, "outerHTML"], [w.ShadowRoot && w.ShadowRoot.prototype, "innerHTML"]].forEach(function (pair) {
    var native = pair[0] && Object.getOwnPropertyDescriptor(pair[0], pair[1]);
    if (!native || !native.set) return;
    Object.defineProperty(pair[0], pair[1], {
      configurable: true, enumerable: true, get: native.get,
      set: function (html) { native.set.call(this, html === null ? html : fixHtml(html)); }
    });
  });
  var insert = w.Element.prototype.insertAdjacentHTML;
  w.Element.prototype.insertAdjacentHTML = function (where, html) { return insert.call(this, where, fixHtml(html)); };
  ["write", "writeln"].forEach(function (name) {
    var native = d[name];
    d[name] = function () { return native.apply(d, Array.prototype.map.call(arguments, fixHtml)); };
  });

  // Links and forms stay in this frame, or go to the person's browser.
  function leaves(target) { return /^_(blank|top|parent)$/i.test(target || ""); }
  w.addEventListener("click", function (event) {
    if (event.defaultPrevented || event.button) return;
    var from = event.composedPath ? event.composedPath()[0] : event.target;
    var link = from && from.closest && from.closest("a[href],area[href]");
    if (!link) return;
    var raw = getAttribute.call(link, "href");
    if (raw.charAt(0) === "#") { event.preventDefault(); l.hash = raw; return; }
    var x = parse(raw);
    if (!x || !/^https?:$/.test(x.protocol)) return;
    if (!isOwn(x)) { event.preventDefault(); tell({ termixPage: "open", url: x.href }); return; }
    var to = fix(raw);
    if (to !== raw) setAttribute.call(link, "href", to);
    if (leaves(link.target)) link.target = "_self";
  });
  function prepare(form, button) {
    var raw = (button && getAttribute.call(button, "formaction")) || getAttribute.call(form, "action");
    if (!raw) setAttribute.call(form, "action", ORIGIN + here());
    else if (!button || !getAttribute.call(button, "formaction")) setAttribute.call(form, "action", fix(raw));
    if (leaves(getAttribute.call(form, "target"))) setAttribute.call(form, "target", "_self");
  }
  w.addEventListener("submit", function (event) {
    if (event.target && event.target.tagName === "FORM") prepare(event.target, event.submitter);
  }, true);
  var submit = w.HTMLFormElement.prototype.submit;
  w.HTMLFormElement.prototype.submit = function () { prepare(this); return submit.call(this); };
  w.open = function (url) {
    var x = parse(url || "");
    if (!url || !x) return null;
    if (isOwn(x)) go(url); else tell({ termixPage: "open", url: x.href });
    return null;
  };

  // Files from other sites are blocked. The tab says so when it matters.
  d.addEventListener("securitypolicyviolation", function (event) {
    if (/^https?:/.test(event.blockedURI) && /^(script|style|connect|frame)-src/.test(event.effectiveDirective)) {
      tell({ termixPage: "blocked" });
    }
  });
  tell({ termixPage: "ready", path: l.pathname + l.search });
})`;

/** JSON that can sit in a script without ending it. Latin1 only. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>\u007f-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** The first things in a page's head. */
export function pageHead(config: PageScriptConfig): string {
  return `<script>${SCRIPT}(${scriptJson(config)});</script>`;
}
