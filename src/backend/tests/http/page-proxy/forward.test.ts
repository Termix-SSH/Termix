import http, { type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import express from "express";
import { WebSocket, WebSocketServer } from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPageHttpProxy,
  createPageSocketProxy,
  firstMessage,
  locationPath,
  type HttpProxyOptions,
  type SocketProxyOptions,
} from "../../../http/page-proxy/forward.js";
import {
  createPageTickets,
  type PageTarget,
} from "../../../http/page-proxy/tickets.js";

const servers: http.Server[] = [];
const cleanups: Array<() => void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

async function listen(server: http.Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

type Seen = Pick<IncomingMessage, "method" | "url" | "headers"> & {
  body: string;
};
type Answer = (seen: Seen, res: http.ServerResponse) => void;

const PAGE: Answer = (_seen, res) => {
  res.writeHead(200, {
    "content-type": "text/html",
    "content-security-policy": "default-src *",
    "access-control-allow-origin": "*",
    "set-cookie": "mlSession=leak",
    "x-powered-by": "upstream",
    link: "<stun:stun.test>; rel=ice-server",
  });
  res.end("page");
};

async function setup(
  answer: Answer = PAGE,
  extra: Partial<HttpProxyOptions<PageTarget>> = {},
) {
  const seen: Seen[] = [];
  const upstream = await listen(
    http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const { method, url, headers } = req;
        seen.push({ method, url, headers, body });
        answer({ method, url, headers, body }, res);
      });
    }),
  );
  const tickets = createPageTickets<PageTarget>();
  cleanups.push(() => tickets.endAll());
  const app = express();
  // What core puts on every answer first.
  app.use((_req, res, next) => {
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    next();
  });
  app.use(
    "/web",
    createPageHttpProxy<PageTarget>({
      tickets,
      mayOpen: async () => true,
      upstream: async () => ({
        url: `${upstream}/base/`,
        headers: { cookie: "mlSession=saved" },
      }),
      allow: (_ticket, _method, path) => path !== "/admin.html",
      ...extra,
    }),
  );
  const base = await listen(http.createServer(app));
  const ticket = tickets.issue({ userId: "u1" }, { hostId: 1 });
  return { seen, tickets, base, page: `${base}/web/${ticket.id}`, ticket };
}

function sandboxOf(res: Response): string {
  const csp = res.headers.get("content-security-policy") ?? "";
  return csp.split(";").find((part) => part.startsWith("sandbox")) ?? "";
}

function expectLockedDown(res: Response): void {
  expect(sandboxOf(res)).toContain("allow-scripts");
  expect(sandboxOf(res)).not.toContain("allow-same-origin");
  expect(res.headers.get("content-security-policy")).toContain(
    "frame-ancestors 'self'",
  );
  expect(res.headers.get("set-cookie")).toBeNull();
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("cache-control")).toBe("no-store");
}

describe("page HTTP proxy", () => {
  it("sends Termix's login there, never the browser's", async () => {
    const { page, seen } = await setup();
    const res = await fetch(`${page}/stream.html?hostId=9`, {
      headers: {
        cookie: "jwt=termix-session",
        authorization: "Bearer termix",
        "x-termix-device-id": "device",
        "x-forwarded-for": "1.2.3.4",
        accept: "text/html",
      },
    });
    expect(await res.text()).toBe("page");
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("/base/stream.html?hostId=9");
    expect(seen[0].headers.cookie).toBe("mlSession=saved");
    expect(seen[0].headers.accept).toBe("text/html");
    expect(JSON.stringify(seen[0].headers)).not.toContain("termix");
    expect(seen[0].headers["x-forwarded-for"]).toBeUndefined();
  });

  it("answers in a sandbox, with no upstream cookie or policy", async () => {
    const { page } = await setup();
    const res = await fetch(`${page}/stream.html`);
    expectLockedDown(res);
    expect(res.headers.get("content-security-policy")).not.toContain(
      "default-src *",
    );
    expect(res.headers.get("x-powered-by")).not.toBe("upstream");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("x-frame-options")).toBeNull();
    expect(res.headers.get("link")).toContain("ice-server");
  });

  it("names its own address, which Safari needs in a sandbox", async () => {
    const { page, base } = await setup();
    const res = await fetch(`${page}/stream.html`);
    const csp = res.headers.get("content-security-policy") ?? "";
    for (const name of [
      "script-src",
      "style-src",
      "img-src",
      "font-src",
      "media-src",
      "connect-src",
      "worker-src",
    ]) {
      expect(csp).toContain(`${name} 'self' ${base}`);
    }
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("form-action 'none'");
  });

  it("sandboxes every refusal too", async () => {
    const { page, base, ticket, tickets } = await setup();
    const wrong = await fetch(`${base}/web/guess/stream.html`);
    const none = await fetch(`${base}/web/`);
    const admin = await fetch(`${page}/admin.html`);
    tickets.end(ticket.id);
    const ended = await fetch(`${page}/stream.html`);
    expect([wrong, none, admin, ended].map((res) => res.status)).toEqual([
      403, 403, 404, 403,
    ]);
    [wrong, none, admin, ended].forEach(expectLockedDown);
  });

  it("asks on every request whether the person still may", async () => {
    let may = true;
    const { page } = await setup(PAGE, { mayOpen: async () => may });
    expect((await fetch(`${page}/a.js`)).status).toBe(200);
    may = false;
    expect((await fetch(`${page}/a.js`)).status).toBe(403);
  });

  it("can not be sent to another server by its path", async () => {
    const { page, seen } = await setup();
    await fetch(`${page}//evil.test/x`);
    await fetch(`${page}/http://evil.test/x`);
    await fetch(`${page}/@evil.test/x`);
    expect(seen).toHaveLength(3);
    expect(seen.every(({ url }) => url?.startsWith("/base/"))).toBe(true);
  });

  it("serves its own files without asking the server", async () => {
    const { page, seen } = await setup(PAGE, {
      serve: (ticket, path) =>
        path === "/config.js"
          ? { type: "text/javascript", body: ticket.id }
          : null,
    });
    const res = await fetch(`${page}/config.js`);
    expect(page).toContain(await res.text());
    expect(res.headers.get("content-type")).toContain("text/javascript");
    expectLockedDown(res);
    expect(seen).toHaveLength(0);
  });

  it("checks a body before it goes on and sends it unchanged", async () => {
    const onRefused = vi.fn();
    const { page, seen } = await setup(PAGE, {
      checkBody: (_ticket, _method, _path, body) =>
        body.toString() !== "other pc",
      onRefused,
    });
    const send = (body: string) =>
      fetch(`${page}/offer`, {
        method: "POST",
        headers: { "content-type": "application/sdp" },
        body,
      });
    expect((await send("other pc")).status).toBe(403);
    expect(onRefused).toHaveBeenCalledOnce();
    expect((await send("my pc\r\n")).status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: "POST", body: "my pc\r\n" });
    expect(seen[0].headers["content-type"]).toBe("application/sdp");
  });

  it("refuses a body over the limit", async () => {
    const { page, seen } = await setup();
    const res = await fetch(`${page}/offer`, {
      method: "POST",
      body: "x".repeat(300 * 1024),
    }).catch(() => null);
    if (res) expect(res.status).toBe(413);
    expect(seen).toHaveLength(0);
  });

  it("does not follow or pass on a redirect", async () => {
    const { page } = await setup((_seen, res) => {
      res.writeHead(302, { location: "https://evil.test/" });
      res.end();
    });
    const res = await fetch(`${page}/stream.html`, { redirect: "manual" });
    expect(res.status).toBe(502);
    expect(res.headers.get("location")).toBeNull();
  });

  it("makes a new resource's address relative and tells its owner", async () => {
    const onLocation = vi.fn();
    const { page } = await setup(
      (_seen, res) => {
        res.writeHead(201, { location: "/base/offer/3" });
        res.end();
      },
      { onLocation },
    );
    const res = await fetch(`${page}/offer`, { method: "POST", body: "x" });
    expect(res.status).toBe(201);
    expect(res.headers.get("location")).toBe("offer/3");
    expect(onLocation).toHaveBeenCalledWith(
      expect.objectContaining({ target: { hostId: 1 } }),
      "/offer/3",
    );
  });

  it("signs in again once when the server forgot its login", async () => {
    let calls = 0;
    const signInAgain = vi.fn();
    const { page } = await setup(
      (seen, res) => {
        calls += 1;
        if (calls === 1) {
          res.writeHead(401);
          res.end();
        } else PAGE(seen, res);
      },
      { signInAgain },
    );
    expect((await fetch(`${page}/a.js`)).status).toBe(200);
    expect(signInAgain).toHaveBeenCalledOnce();
  });

  it("passes on a second 401 instead of trying for ever", async () => {
    const { page, seen } = await setup((_seen, res) => {
      res.writeHead(401);
      res.end();
    });
    expect((await fetch(`${page}/a.js`)).status).toBe(401);
    expect(seen).toHaveLength(2);
  });

  it("uses the method the feature names", async () => {
    const { page, seen } = await setup(PAGE, {
      methodFor: (method, path) => (path === "/ice" ? "OPTIONS" : method),
    });
    await fetch(`${page}/ice`);
    expect(seen[0].method).toBe("OPTIONS");
  });

  it("gives no details when the server is down", async () => {
    const { page } = await setup(PAGE, {
      upstream: async () => ({ url: "http://127.0.0.1:1", headers: {} }),
    });
    const down = await fetch(`${page}/a.js`);
    expect(down.status).toBe(502);
    expect(await down.json()).toEqual({ error: "The server did not answer" });

    const { page: other } = await setup(PAGE, {
      upstream: async () => {
        throw new Error("secret");
      },
    });
    const failed = await fetch(`${other}/a.js`);
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain("secret");
  });
});

describe("locationPath", () => {
  it("keeps only addresses on the server", () => {
    const base = "http://ml.test:8090/base/";
    expect(locationPath("/base/offer/0", base)).toBe("/offer/0");
    expect(locationPath("http://ml.test:8090/base/x?a=1", base)).toBe("/x?a=1");
    expect(locationPath("/other", base)).toBeNull();
    expect(locationPath("https://evil.test/base/x", base)).toBeNull();
    expect(locationPath("//evil.test/base/x", base)).toBeNull();
    expect(locationPath("http://[", base)).toBeNull();
    expect(locationPath("/x", "http://ml.test")).toBe("/x");
  });
});

/** A client frame: always masked. */
function frame(text: string, first = 0x81, masked = true): Buffer {
  const payload = Buffer.from(text);
  const mask = Buffer.from([1, 2, 3, 4]);
  const head =
    payload.length < 126
      ? Buffer.from([first, payload.length | (masked ? 0x80 : 0)])
      : Buffer.from([
          first,
          126 | (masked ? 0x80 : 0),
          payload.length >> 8,
          payload.length & 0xff,
        ]);
  return Buffer.concat([
    head,
    ...(masked ? [mask] : []),
    payload.map((byte, i) => (masked ? byte ^ mask[i % 4] : byte)),
  ]);
}

describe("firstMessage", () => {
  it("reads one whole text message", () => {
    expect(firstMessage(frame("hello"))).toBe("hello");
    const long = "x".repeat(500);
    expect(firstMessage(frame(long))).toBe(long);
  });

  it("waits for the rest", () => {
    const whole = frame("x".repeat(500));
    for (const length of [0, 1, 3, 6, whole.length - 1]) {
      expect(firstMessage(whole.subarray(0, length))).toBeNull();
    }
  });

  it("refuses binary, split, unmasked and huge messages", () => {
    expect(firstMessage(frame("x", 0x82))).toBe(false);
    expect(firstMessage(frame("x", 0x01))).toBe(false);
    expect(firstMessage(frame("x", 0xc1))).toBe(false);
    expect(firstMessage(frame("x", 0x81, false))).toBe(false);
    expect(firstMessage(Buffer.from([0x81, 0xff, 0, 0]))).toBe(false);
  });
});

describe("page socket proxy", () => {
  async function socketSetup(
    extra: Partial<SocketProxyOptions<PageTarget>> = {},
  ) {
    const seen: IncomingMessage[] = [];
    const got: string[] = [];
    const wss = new WebSocketServer({ noServer: true });
    cleanups.push(() => {
      for (const client of wss.clients) client.terminate();
      wss.close();
    });
    const upstreamServer = http.createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    upstreamServer.on("upgrade", (req, socket, head) => {
      seen.push(req);
      wss.handleUpgrade(req, socket as Duplex, head, (ws) => {
        ws.on("message", (data) => {
          got.push(data.toString());
          ws.send(`echo ${data.toString()}`);
        });
      });
    });
    const upstream = await listen(upstreamServer);
    const tickets = createPageTickets<PageTarget>();
    cleanups.push(() => tickets.endAll());
    const proxy = createPageSocketProxy<PageTarget>({
      tickets,
      mayOpen: async () => true,
      upstream: async () => ({
        url: upstream,
        headers: { cookie: "mlSession=saved" },
      }),
      path: "/stream",
      checkFirst: (_ticket, message) => message.startsWith("mine"),
      ...extra,
    });
    const server = http.createServer();
    server.on("upgrade", proxy);
    const base = (await listen(server)).replace("http", "ws");
    const ticket = tickets.issue({ userId: "u1" }, { hostId: 1 });
    const connect = (id = ticket.id) => {
      const ws = new WebSocket(`${base}/?ticket=${id}`, {
        headers: { cookie: "jwt=termix", authorization: "Bearer termix" },
      });
      cleanups.push(() => ws.terminate());
      const messages: string[] = [];
      ws.on("message", (data) => messages.push(data.toString()));
      const opened = new Promise<boolean>((done) => {
        ws.on("open", () => done(true));
        ws.on("error", () => done(false));
      });
      const closed = new Promise<void>((done) => ws.on("close", () => done()));
      return { ws, messages, opened, closed };
    };
    return { seen, got, tickets, ticket, connect };
  }

  it("connects to the one path with Termix's login only", async () => {
    const { connect, seen, got } = await socketSetup();
    const { ws, messages, opened } = connect();
    expect(await opened).toBe(true);
    ws.send("mine 1");
    ws.send("anything after");
    await vi.waitFor(() =>
      expect(messages).toEqual(["echo mine 1", "echo anything after"]),
    );
    expect(got).toEqual(["mine 1", "anything after"]);
    expect(seen[0].url).toBe("/stream");
    expect(seen[0].headers.cookie).toBe("mlSession=saved");
    expect(JSON.stringify(seen[0].headers)).not.toContain("termix");
  });

  it("closes when the first message names something else", async () => {
    const onRefused = vi.fn();
    const { connect, got } = await socketSetup({ onRefused });
    const { ws, opened, closed } = connect();
    await opened;
    ws.send("other pc");
    await closed;
    expect(got).toEqual([]);
    expect(onRefused).toHaveBeenCalledOnce();
  });

  it("needs a good ticket and the permission", async () => {
    const { connect, seen } = await socketSetup();
    expect(await connect("guess").opened).toBe(false);
    expect(await connect("").opened).toBe(false);
    const denied = await socketSetup({ mayOpen: async () => false });
    expect(await denied.connect().opened).toBe(false);
    expect([...seen, ...denied.seen]).toEqual([]);
  });

  it("closes with its ticket", async () => {
    const { connect, tickets, ticket } = await socketSetup();
    const { opened, closed } = connect();
    await opened;
    tickets.end(ticket.id);
    await closed;
  });

  it("answers 502 when the server is down or says no", async () => {
    const down = await socketSetup({
      upstream: async () => ({ url: "http://127.0.0.1:1", headers: {} }),
    });
    expect(await down.connect().opened).toBe(false);
    const broken = await socketSetup({
      upstream: async () => {
        throw new Error("no login");
      },
    });
    expect(await broken.connect().opened).toBe(false);
    const plain = await listen(
      http.createServer((_req, res) => res.writeHead(401).end()),
    );
    const refused = await socketSetup({
      upstream: async () => ({ url: plain, headers: {} }),
    });
    expect(await refused.connect().opened).toBe(false);
  });
});
