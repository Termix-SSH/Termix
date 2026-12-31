import http, { type IncomingMessage } from "node:http";
import net, { type AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import zlib from "node:zlib";
import express from "express";
import { WebSocket, WebSocketServer } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import {
  createPageHttpProxy,
  createPageSocketProxy,
  sitePath,
} from "../../../http/page-proxy/forward.js";
import {
  createPageSite,
  unpackHeaders,
} from "../../../http/page-proxy/site.js";
import {
  createSiteState,
  type SiteState,
} from "../../../http/page-proxy/site-state.js";
import { createPageTickets } from "../../../http/page-proxy/tickets.js";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function listen(server: http.Server): Promise<string> {
  cleanups.push(() => {
    server.closeAllConnections();
    return new Promise((done) => server.close(done));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

type Seen = Pick<IncomingMessage, "method" | "url" | "headers"> & {
  body: string;
};
type Answer = (seen: Seen, res: http.ServerResponse) => void;
interface Target {
  hostId: number;
  state: SiteState;
}

const LAN = "http://10.0.0.5:8080";
const FRAME = { "sec-fetch-dest": "iframe", accept: "text/html" };

async function setup(answer: Answer) {
  const seen: Seen[] = [];
  const sockets: IncomingMessage[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const { method, url, headers } = req;
      seen.push({ method, url, headers, body });
      answer({ method, url, headers, body }, res);
    });
  });
  const echo = new WebSocketServer({ server });
  echo.on("connection", (socket, request) => {
    sockets.push(request);
    socket.on("message", (data) => socket.send(`echo ${String(data)}`));
  });
  const upstream = await listen(server);

  const tickets = createPageTickets<Target>();
  cleanups.push(() => tickets.endAll());
  const access = { allowed: true, down: false };
  const common = {
    tickets,
    mayOpen: async () => access.allowed,
    upstream: async () => {
      if (access.down) throw new Error("connect ECONNREFUSED 10.0.0.5");
      return { url: upstream, headers: {} };
    },
    site: createPageSite<Target>({
      state: ({ target }) => target.state,
      prefix: ({ id }) => `/web/${id}`,
      socketPath: () => "/ws/socket",
      aliases: () => [LAN],
    }),
  };
  const app = express();
  app.use((_req, res, next) => {
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    next();
  });
  app.use("/web", createPageHttpProxy(common));
  const termix = http.createServer(app);
  const upgrade = createPageSocketProxy(common);
  termix.on("upgrade", (req, socket, head) =>
    upgrade(req, socket as Duplex, head),
  );
  const base = await listen(termix);
  const issue = () =>
    tickets.issue({ userId: "u1" }, { hostId: 1, state: createSiteState() });
  const ticket = issue();
  const at = `/web/${ticket.id}`;
  return {
    access,
    at,
    base,
    issue,
    seen,
    sockets,
    ticket,
    tickets,
    upstream,
    get: (path: string, init: RequestInit = {}) =>
      fetch(base + at + path, { redirect: "manual", ...init }),
  };
}

const page: Answer = (_seen, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end('<head></head><a href="/x">x</a>');
};

/** Every answer a browser could show has to be boxed in. */
function expectBoxed(res: Response) {
  const csp = res.headers.get("content-security-policy") ?? "";
  const sandbox = /^sandbox ([^;]*);/.exec(csp)?.[1] ?? "";
  expect(sandbox).toContain("allow-scripts");
  expect(sandbox).not.toMatch(/same-origin|popups|top-navigation/);
  expect(res.headers.get("set-cookie")).toBeNull();
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("cache-control")).toBe("no-store");
}

describe("a site behind a ticket", () => {
  it("names its own address, which Safari needs in a sandbox", async () => {
    const { get, base } = await setup(page);
    const res = await get("/", { headers: FRAME });
    const csp = res.headers.get("content-security-policy") ?? "";
    for (const name of ["script-src", "frame-src", "base-uri", "form-action"]) {
      expect(csp).toContain(`${name} 'self' ${base}`);
    }
  });

  it("is boxed in on every answer, errors and redirects included", async () => {
    const { get, access, base } = await setup((seen, res) => {
      if (seen.url === "/move") {
        res.writeHead(302, { location: "/next", "set-cookie": "a=1" });
      } else if (seen.url === "/away") {
        res.writeHead(302, { location: "http://169.254.169.254/" });
      } else if (seen.url === "/broken") res.writeHead(500);
      else {
        res.writeHead(200, {
          "content-type": "image/svg+xml",
          "content-security-policy": "default-src *",
          "x-frame-options": "DENY",
          "set-cookie": "a=1",
        });
      }
      res.end("<svg/>");
    });
    for (const path of ["/pic.svg", "/move", "/away", "/broken"]) {
      expectBoxed(await get(path, { headers: FRAME }));
    }
    expect((await get("/pic.svg")).headers.get("x-frame-options")).toBeNull();
    expectBoxed(await fetch(`${base}/web/guess/`));
    access.allowed = false;
    expectBoxed(await get("/"));
    access.allowed = true;
    access.down = true;
    const down = await get("/");
    expectBoxed(down);
    expect(down.status).toBe(502);
    expect(await down.text()).not.toMatch(/ECONN|10\.0\.0/);
  });

  it("never sends Termix's cookies or login on, or the site's cookies back", async () => {
    const { get, seen, ticket } = await setup((_seen, res) => {
      res.writeHead(200, {
        "content-type": "application/json",
        "set-cookie": ["sid=abc; HttpOnly; Path=/", "theme=dark; Path=/"],
      });
      res.end("{}");
    });
    const headers = {
      cookie: "jwt=termix-login",
      authorization: "Bearer termix-login",
      "x-api-key": "termix-login",
      "x-forwarded-for": "1.2.3.4",
      referer: "https://termix.test/plugin-api/web-endpoint/p/secret",
      origin: "null",
      "x-termix-page-headers": encodeURIComponent(
        JSON.stringify({ cookie: "evil=1", "x-csrf": "tok", host: "evil" }),
      ),
    };
    const res = await get("/a", { headers });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-termix-page")).toBe("cookies");
    await get("/b", { headers });
    expect(JSON.stringify(seen)).not.toMatch(
      /termix-login|evil|secret|1\.2\.3/,
    );
    expect(seen[0].headers.cookie).toBeUndefined();
    expect(seen[1].headers.cookie).toBe("sid=abc; theme=dark");
    expect(seen[1].headers["x-csrf"]).toBe("tok");
    expect(seen[1].headers.origin).toMatch(/^http:\/\/127\.0\.0\.1:/);
    expect(ticket.target.state.cookies.visible("/")).toBe("theme=dark");
  });

  it("only ever asks its own server", async () => {
    const other = await setup(page);
    const { base, at, seen } = await setup(page);
    const host = other.upstream.replace("http://", "");
    const { port } = new URL(base);
    // A raw request, since fetch would tidy these up.
    for (const path of [
      `//${host}/x`,
      `/http://${host}/x`,
      `/@${host}/x`,
      `/\\${host}/x`,
      `/..//${host}/x`,
      `/%2f%2f${host}/x`,
    ]) {
      await new Promise<void>((done) => {
        const socket = net.connect(Number(port), "127.0.0.1", () =>
          socket.write(
            `GET ${at}${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`,
          ),
        );
        socket.on("data", () => undefined);
        socket.on("close", () => done());
      });
    }
    expect(other.seen).toEqual([]);
    expect(seen.length).toBeGreaterThan(3);
    for (const { headers } of seen) expect(headers.host).not.toBe(host);
  });

  it("follows a redirect on its own server and stops at any other", async () => {
    const { get, at, seen, upstream } = await setup((asked, res) => {
      const to: Record<string, string> = {
        "/rel": "next?a=1#top",
        "/lan": `${LAN}/ui/`,
        "/self": `${upstream}/ui/`,
        "/port": "http://10.0.0.5:9999/",
        "/scheme": "https://10.0.0.5:8080/",
        "/login": "http://user:pass@10.0.0.5:8080/",
        "/slashes": "//evil.test/",
        "/js": "javascript:alert(1)",
      };
      res.writeHead(302, { location: to[asked.url ?? ""] ?? "/" });
      res.end();
    });
    const go = async (path: string) => {
      const res = await get(path, { headers: FRAME });
      return [res.status, res.headers.get("location")];
    };
    expect(await go("/rel")).toEqual([302, `${at}/next?a=1#top`]);
    expect(await go("/lan")).toEqual([302, `${at}/ui/`]);
    expect(await go("/self")).toEqual([302, `${at}/ui/`]);
    for (const path of ["/port", "/scheme", "/login", "/slashes", "/js"]) {
      expect(await go(path)).toEqual([502, null]);
    }
    expect(seen).toHaveLength(8);
    const told = await (await get("/slashes", { headers: FRAME })).text();
    expect(told).toContain('"problem":"elsewhere","url":"//evil.test/"');
  });

  it("can't be opened as a page of its own", async () => {
    const { get, seen } = await setup(page);
    const res = await get("/", { headers: { "sec-fetch-dest": "document" } });
    expect(res.status).toBe(403);
    expectBoxed(res);
    expect(seen).toEqual([]);
  });

  it("changes a page, and gives a call the same bytes", async () => {
    const { get, at } = await setup(page);
    const shown = await (await get("/ui/?q=1", { headers: FRAME })).text();
    expect(shown).toContain(`<a href="${at}/x">`);
    expect(shown).toContain(`<base data-termix href="${at}/ui/?q=1">`);
    const called = await (
      await get("/ui/", { headers: { accept: "*/*" } })
    ).text();
    expect(called).toBe('<head></head><a href="/x">x</a>');
    // Browsers name no destination without https.
    const plain = await get("/", {
      headers: { accept: "text/html,application/xhtml+xml,*/*" },
    });
    expect(await plain.text()).toContain("data-termix");
  });

  it("unpacks what it changes and passes the rest on packed", async () => {
    const css = "a{b:url(/x.png)}";
    const packed: Record<string, Buffer> = {
      gzip: zlib.gzipSync(css),
      br: zlib.brotliCompressSync(css),
      deflate: zlib.deflateSync(css),
    };
    const { get, at } = await setup((seen, res) => {
      const [, kind, type] = (seen.url ?? "").split("/");
      res.writeHead(200, {
        "content-type": type === "css" ? "text/css" : "image/png",
        "content-encoding": kind,
        etag: '"1"',
      });
      res.end(packed[kind] ?? css);
    });
    for (const kind of Object.keys(packed)) {
      const res = await get(`/${kind}/css`);
      expect(await res.text()).toBe(`a{b:url(${at}/x.png)}`);
      expect(res.headers.get("etag")).toBeNull();
    }
    const image = await get("/gzip/png");
    expect(image.headers.get("content-encoding")).toBe("gzip");
    expect(await image.text()).toBe(css);
    // One it can't unpack goes on as it is.
    expect((await get("/zstd/css")).headers.get("content-encoding")).toBe(
      "zstd",
    );
  });

  it("passes on uploads, ranges, methods and big text as they are", async () => {
    const big = `/* url(/x) */${"x".repeat(9 * 1024 * 1024)}`;
    const { get, seen } = await setup((asked, res) => {
      if (asked.url === "/big.css") {
        res.writeHead(200, { "content-type": "text/css" });
        return res.end(big);
      }
      res.writeHead(asked.headers.range ? 206 : 200, {
        "content-type": "text/css",
        "x-total": "5",
        "x-accel-redirect": "/etc/passwd",
        refresh: "3; url=/again",
      });
      res.end("url(/y)");
    });
    expect(await (await get("/big.css")).text()).toBe(big);
    const put = await get("/file", {
      method: "PUT",
      body: "x".repeat(300_000),
    });
    expect(seen[1]).toMatchObject({ method: "PUT" });
    expect(seen[1].body).toHaveLength(300_000);
    expect(put.headers.get("x-total")).toBe("5");
    expect(put.headers.get("x-accel-redirect")).toBeNull();
    expect(put.headers.get("refresh")).toMatch(/^3; url=\/web\/.*\/again$/);
    const part = await get("/file", { headers: { range: "bytes=0-6" } });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe("url(/y)");
  });

  it("asks for a login in Termix and sends it only to this site", async () => {
    const { get, ticket, seen } = await setup((asked, res) => {
      if (asked.headers.authorization) return page(asked, res);
      const kind = asked.url === "/digest" ? "Digest" : "Basic";
      res.writeHead(401, { "www-authenticate": `${kind} realm="x"` });
      res.end("no");
    });
    const first = await get("/", { headers: FRAME });
    expect(first.status).toBe(401);
    expect(first.headers.get("www-authenticate")).toBeNull();
    expect(await first.text()).toContain('"problem":"login"');
    expect(await (await get("/digest", { headers: FRAME })).text()).toContain(
      '"problem":"login-kind"',
    );
    expect(await (await get("/api")).text()).toBe("no");
    ticket.target.state.login = { username: "a", password: "b" };
    expect((await get("/", { headers: FRAME })).status).toBe(200);
    expect(seen.at(-1)?.headers.authorization).toBe(`Basic ${btoa("a:b")}`);
  });

  it("keeps the page's cookies and storage per ticket", async () => {
    const { get, base, issue } = await setup(page);
    const own = (what: string) => `/__termix/${what}`;
    const post = (what: string, body: string) =>
      get(own(what), { method: "POST", body });
    expect(await (await post("cookie?path=/", "a=1; path=/")).text()).toBe(
      "a=1",
    );
    expect((await post("local", '{"k":"v</script>"}')).status).toBe(204);
    expect((await post("session", '{"s":"1"}')).status).toBe(204);
    expect((await post("local", "nope")).status).toBe(400);
    expect((await post("other", "{}")).status).toBe(404);
    expect((await get(own("local"))).status).toBe(404);
    expect((await post("local", "x".repeat(6 * 1024 * 1024))).status).toBe(413);
    const text = await (await get("/", { headers: FRAME })).text();
    expect(text).toContain('"cookie":"a=1"');
    expect(text).toContain('"k":"v\\u003c/script\\u003e"');

    const other = await fetch(`${base}/web/${issue().id}/`, { headers: FRAME });
    expect(await other.text()).toContain('"cookie":"","local":{},"session":{}');
  });

  it("says in plain words when the server is gone, once more for a page", async () => {
    let drops = 1;
    const { get, seen } = await setup((asked, res) => {
      if (drops-- > 0) return void res.socket?.destroy();
      page(asked, res);
    });
    expect((await get("/")).status).toBe(200);
    expect(seen).toHaveLength(2);
    drops = 9;
    const post = await get("/", { method: "POST", body: "x" });
    expect(await post.json()).toMatchObject({ code: "unreachable" });
    expect(seen).toHaveLength(3);
  });
});

describe("a site's sockets", () => {
  const open = (url: string) =>
    new Promise<WebSocket>((resolve, reject) => {
      const socket = new WebSocket(url, { headers: { cookie: "jwt=termix" } });
      cleanups.push(() => socket.terminate());
      socket.on("open", () => resolve(socket));
      socket.on("error", reject);
    });

  it("reach the path the page asked for, as that site", async () => {
    const { base, ticket, sockets, tickets, upstream } = await setup(page);
    ticket.target.state.cookies.setFromPage("sid=1; path=/", "/");
    const url = `${base.replace("http", "ws")}/ws/socket?ticket=${ticket.id}`;
    const socket = await open(`${url}&path=${encodeURIComponent("/echo?x=1")}`);
    const answer = new Promise((done) =>
      socket.once("message", (data) => done(String(data))),
    );
    socket.send("hi");
    expect(await answer).toBe("echo hi");
    expect(sockets[0].url).toBe("/echo?x=1");
    expect(sockets[0].headers.cookie).toBe("sid=1");
    expect(sockets[0].headers.origin).toBe(upstream);
    const closed = new Promise((done) => socket.once("close", done));
    tickets.end(ticket.id);
    await closed;
  });

  it("are refused without a ticket, access or a plain path", async () => {
    const { base, ticket, sockets, access } = await setup(page);
    const url = `${base.replace("http", "ws")}/ws/socket?ticket=`;
    await expect(open(`${url}guess&path=/`)).rejects.toThrow("403");
    await expect(open(`${url}${ticket.id}`)).rejects.toThrow("400");
    await expect(open(`${url}${ticket.id}&path=http://x/`)).rejects.toThrow(
      "400",
    );
    access.allowed = false;
    await expect(open(`${url}${ticket.id}&path=/`)).rejects.toThrow("403");
    expect(sockets).toEqual([]);
  });

  it("take only a path", () => {
    expect(sitePath("/a?b=/c")).toEqual(["/a", "?b=/c"]);
    for (const bad of [null, "", "a", "/a b", "/\\x", "ws://x/"]) {
      expect(sitePath(bad)).toBeNull();
    }
  });
});

describe("a page's own headers", () => {
  const pack = (value: unknown) => encodeURIComponent(JSON.stringify(value));

  it("leaves out what a browser would not let a page set", () => {
    expect(
      unpackHeaders(
        pack({
          Authorization: "Bearer own",
          "X-CSRF": "1",
          Cookie: "a",
          Host: "x",
          Origin: "x",
          "Sec-Fetch-Site": "x",
          "Proxy-Authorization": "x",
          "X-Forwarded-For": "x",
          "Transfer-Encoding": "chunked",
          "bad name": "x",
          "x-break": "a\r\nb: c",
          "x-number": 5,
        }),
      ),
    ).toEqual({ authorization: "Bearer own", "x-csrf": "1" });
  });

  it("takes nothing broken or too long", () => {
    for (const bad of [undefined, "%", "nope", "null", "x".repeat(17_000)]) {
      expect(unpackHeaders(bad)).toEqual({});
    }
  });
});
