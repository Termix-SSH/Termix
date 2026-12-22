import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  pageHead,
  PAGE_HEADERS,
  PAGE_NOTE,
  type PageScriptConfig,
} from "../../../http/page-proxy/page-script.js";

const P = "/web/tick";
const TERMIX = "https://termix.test";

interface Call {
  url: string;
  init: RequestInit;
}

const doms: JSDOM[] = [];
afterEach(() => {
  for (const dom of doms.splice(0)) dom.window.close();
});

/** A page of the site at /ui/, as the browser runs it. */
function open(body = "", config: Partial<PageScriptConfig> = {}) {
  const calls: Call[] = [];
  const told: unknown[] = [];
  const sockets: string[] = [];
  const beacons: string[] = [];
  const xhr: Array<{ url: string; headers: Record<string, string> }> = [];
  const head = pageHead({
    prefix: P,
    socket: "/ws/socket",
    ticket: "tick",
    own: ["127.0.0.1:8080", "nas.lan"],
    cookie: "theme=dark",
    local: { token: "</script>\u2028é" },
    session: {},
    ...config,
  });
  const dom = new JSDOM(
    `<!doctype html><head>${head}<base data-termix href="${P}/ui/?q=1"></head><body>${body}</body>`,
    {
      url: `${TERMIX}${P}/ui/?q=1`,
      runScripts: "dangerously",
      beforeParse(window) {
        Object.assign(window, {
          Headers,
          Request,
          Response,
          fetch: (url: string, init: RequestInit = {}) => {
            calls.push({ url: String(url), init });
            return Promise.resolve(
              new Response("ok", { headers: { [PAGE_NOTE]: "cookies" } }),
            );
          },
          WebSocket: class {
            constructor(url: string) {
              sockets.push(url);
            }
          },
        });
        Object.defineProperty(window.navigator, "sendBeacon", {
          writable: true,
          value: (url: string) => beacons.push(url),
        });
        Object.defineProperty(window, "parent", {
          value: { postMessage: (message: unknown) => told.push(message) },
        });
        const X = window.XMLHttpRequest.prototype;
        X.open = function (this: { at: number }, _m: string, url: string) {
          this.at = xhr.push({ url, headers: {} }) - 1;
        } as never;
        X.setRequestHeader = function (
          this: { at: number },
          name: string,
          value: string,
        ) {
          xhr[this.at].headers[name] = value;
        } as never;
        X.send = function () {} as never;
      },
    },
  );
  doms.push(dom);
  const window = dom.window as unknown as Window & typeof globalThis;
  const run = (code: string) => dom.window.eval(code) as unknown;
  return { window, run, calls, told, sockets, beacons, xhr };
}

const unpacked = (value: unknown) => JSON.parse(decodeURIComponent(`${value}`));

describe("the script in a proxied page", () => {
  it("shows the page its own address and tells the tab", () => {
    const { run, told } = open();
    expect(run("location.pathname + location.search")).toBe("/ui/?q=1");
    expect(told).toEqual([{ termixPage: "ready", path: "/ui/?q=1" }]);
    run("history.pushState({}, '', '/ui/users?a=1')");
    expect(run("location.pathname")).toBe("/ui/users");
    expect(told.at(-1)).toEqual({ termixPage: "path", path: "/ui/users?a=1" });
    // Files next to it still go through the ticket.
    expect(run("document.baseURI")).toBe(`${TERMIX}${P}/ui/users?a=1`);
    run("history.replaceState({n: 1}, '')");
    expect(run("location.pathname + history.state.n")).toBe("/ui/users1");
  });

  it("gives routers their root from the base element", () => {
    const { run } = open('<base id="own" href="/web/tick/app/">');
    const base = "document.querySelector('base[data-termix]')";
    expect(run(`${base}.getAttribute('href')`)).toBe("/");
    expect(run(`${base}.href`)).toBe(`${TERMIX}/`);
    expect(run("own.getAttribute('href')")).toBe("/app/");
    expect(run("own.href")).toBe(`${TERMIX}/app/`);
  });

  it("sends requests through the ticket, with no login of the browser", async () => {
    const { run, calls } = open();
    run(
      "fetch('/api', {method: 'PUT', headers: {'X-CSRF': 't', Accept: 'a/b'}, credentials: 'include', mode: 'same-origin'})",
    );
    run(
      "fetch('more?x=1'); fetch('http://nas.lan/lan'); fetch('https://cdn.test/x')",
    );
    expect(calls.map(({ url }) => url)).toEqual([
      `${TERMIX}${P}/api`,
      // Goes there by itself, from the base element.
      "more?x=1",
      `${TERMIX}${P}/lan`,
      "https://cdn.test/x",
    ]);
    const { init } = calls[0];
    expect(init).toMatchObject({ credentials: "omit", mode: "cors" });
    const headers = init.headers as Headers;
    expect(headers.get("accept")).toBe("a/b");
    expect(headers.get("x-csrf")).toBeNull();
    expect(unpacked(headers.get(PAGE_HEADERS))).toEqual({ "x-csrf": "t" });
    expect(run("new Request('/r').url")).toBe(`${TERMIX}${P}/r`);
  });

  it("does the same for the older ways to ask", () => {
    const { run, xhr, sockets, beacons } = open();
    run(
      "var x = new XMLHttpRequest(); x.open('GET', '/old', true, 'me', 'pw'); x.setRequestHeader('X-A', '1');" +
        "x.setRequestHeader('X-A', '2'); x.setRequestHeader('Accept', 'a/b'); x.send(); x.withCredentials",
    );
    expect(xhr[0].url).toBe(`${TERMIX}${P}/old`);
    expect(xhr[0].headers.Accept).toBe("a/b");
    expect(unpacked(xhr[0].headers[PAGE_HEADERS])).toEqual({
      authorization: `Basic ${btoa("me:pw")}`,
      "x-a": "1, 2",
    });
    run("new WebSocket('wss://' + location.host + '/echo?x=1')");
    run("new WebSocket('wss://other.test/x')");
    expect(sockets).toEqual([
      `wss://termix.test/ws/socket?ticket=tick&path=${encodeURIComponent("/echo?x=1")}`,
      "wss://other.test/x",
    ]);
    run("navigator.sendBeacon('/ping')");
    expect(beacons).toEqual([`${TERMIX}${P}/ping`]);
  });

  it("keeps storage on the server", async () => {
    const { run, calls } = open();
    expect(run("localStorage.getItem('token')")).toBe("</script>\u2028é");
    run(
      "localStorage.setItem('a', 1); localStorage.b = 2; localStorage.removeItem('token'); sessionStorage.setItem('s', 'x')",
    );
    expect(run("localStorage.length + localStorage.key(1)")).toBe("2b");
    expect(
      run("Object.keys(localStorage).join() + ('a' in localStorage)"),
    ).toBe("a,btrue");
    expect(run("localStorage.getItem('nope')")).toBeNull();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0].url).toBe(`${P}/__termix/local`);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      a: "1",
      b: "2",
      token: null,
    });
    run("delete localStorage.a; localStorage.clear()");
    expect(run("localStorage.length")).toBe(0);
  });

  it("asks the server for cookies only when they may have changed", async () => {
    const { run, xhr } = open();
    expect(run("document.cookie")).toBe("theme=dark");
    expect(xhr).toEqual([]);
    run("document.cookie = 'a=1; path=/'");
    expect(xhr[0].url).toBe(`${P}/__termix/cookie?path=%2Fui%2F`);
    await run("fetch('/api')");
    run("document.cookie");
    expect(xhr).toHaveLength(2);
  });

  it("sends the addresses scripts put on elements through the ticket", () => {
    const { run } = open('<div id="box"></div>');
    expect(run("var i = new Image(); i.src = '/a.png'; i.src")).toBe(
      `${TERMIX}${P}/a.png`,
    );
    run(
      "var s = document.createElement('img'); s.setAttribute('srcset', '/a.png 1x, /b.png 2x'); s.setAttribute('alt', '/x')",
    );
    expect(run("s.getAttribute('srcset')")).toBe(
      `${TERMIX}${P}/a.png 1x, ${TERMIX}${P}/b.png 2x`,
    );
    expect(run("s.getAttribute('alt')")).toBe("/x");
    run(
      `box.innerHTML = '<a href="/x">/y</a>'; box.insertAdjacentHTML('beforeend', '<img src=/z>')`,
    );
    expect(run("box.innerHTML")).toBe(
      `<a href="${P}/x">/y</a><img src="${P}/z">`,
    );
    run("box.innerHTML = box.innerHTML");
    expect(run("box.firstChild.getAttribute('href')")).toBe(`${P}/x`);
  });

  it("keeps links and forms in the frame and hands others to the tab", () => {
    const { run, told } = open(
      '<a id="own" href="/a" target="_blank">a</a><a id="out" href="https://x.test/">b</a><form id="f"></form>' +
        '<form id="g" action="/go" target="_top"></form>',
    );
    run("addEventListener('click', function (e) { e.preventDefault(); })");
    run("own.click()");
    expect(run("own.getAttribute('href') + own.target")).toBe(
      `${TERMIX}${P}/a_self`,
    );
    run("out.click()");
    expect(told.at(-1)).toEqual({ termixPage: "open", url: "https://x.test/" });
    run("addEventListener('submit', function (e) { e.preventDefault(); })");
    run("f.requestSubmit(); g.requestSubmit()");
    expect(run("f.getAttribute('action')")).toBe(`${TERMIX}${P}/ui/?q=1`);
    expect(run("g.getAttribute('action') + g.target")).toBe(
      `${TERMIX}${P}/go_self`,
    );
    expect(run("open('https://y.test/')")).toBeNull();
    expect(told.at(-1)).toEqual({ termixPage: "open", url: "https://y.test/" });
  });

  it("has no service workers and leaves no trace of its own script", () => {
    const { run, told } = open();
    expect(run("navigator.serviceWorker.controller")).toBeNull();
    expect(run("document.scripts.length")).toBe(0);
    run(
      "document.dispatchEvent(Object.assign(new Event('securitypolicyviolation'), {blockedURI: 'https://cdn.test/x.js', effectiveDirective: 'script-src-elem'}))",
    );
    expect(told.at(-1)).toEqual({ termixPage: "blocked" });
  });
});
