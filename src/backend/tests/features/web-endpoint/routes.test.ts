import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import express from "express";
import { WebSocket, WebSocketServer } from "ws";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const policy = vi.hoisted(() => ({
  assertConnectAllowed: vi.fn(),
  accessRefusalBody: vi.fn((error: { body?: object }) => error.body ?? null),
}));
vi.mock("../../../hosts/connect-policy.js", () => policy);

import type { FeatureContext } from "../../../features/types.js";
import { manifest } from "../../../features/web-endpoint/manifest.js";
import { registerRoutes } from "../../../features/web-endpoint/routes.js";
import { HOST_KEY_MESSAGES } from "../../../hosts/host-key-policy.js";
import { selfSignedPair } from "../../tls/test-certs.js";

type Settings = Record<string, unknown>;
const HOST = { id: 7, name: "nas", ip: "nas.lan" };
const BASE = "/plugin-api/web-endpoint";
const FRAME = { "sec-fetch-dest": "iframe", accept: "text/html" };

const cleanups: Array<() => unknown> = [];
let actor: string | null;
/** Who may do what, changed by a test while pages are open. */
let access: { host: Set<string>; use: Set<string> };
let hostSettings: Settings;
let adminSettings: Settings;
let desktopAvailable: boolean;
let ssh: boolean;
let served: http.IncomingMessage[];
let page: { port: number };
let base: string;

const forward = vi.fn();
const tunnelAt = vi.fn();
const audit = vi.fn();
const warn = vi.fn();
const desktopRequest = vi.fn();
const kv = new Map<string, unknown>();
const watch = { seen: vi.fn(), forHost: vi.fn() };

function listen(server: http.Server | https.Server): Promise<number> {
  cleanups.push(() => {
    server.closeAllConnections();
    return new Promise((done) => server.close(done));
  });
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () =>
      done((server.address() as AddressInfo).port),
    ),
  );
}

const answer: http.RequestListener = (req, res) => {
  served.push(req);
  res.writeHead(200, { "content-type": "text/html", "set-cookie": "sid=1" });
  res.end("<head></head>the page");
};

function endpoint(overrides: Settings = {}) {
  return {
    id: "e1",
    label: "Proxmox",
    scheme: "http",
    port: 8006,
    path: "/ui/",
    access: "termix",
    render: "embedded",
    ...overrides,
  };
}
const setPages = (...endpoints: Settings[]) => {
  hostSettings = { enableWebUi: true, webUiConfig: { endpoints } };
};

beforeEach(async () => {
  vi.clearAllMocks();
  kv.clear();
  served = [];
  actor = "u1";
  access = { host: new Set(["u1", "u2"]), use: new Set(["u1", "u2"]) };
  adminSettings = {};
  desktopAvailable = false;
  ssh = true;
  setPages(endpoint());
  policy.assertConnectAllowed.mockResolvedValue(undefined);
  desktopRequest.mockResolvedValue({ success: true });
  watch.seen.mockResolvedValue(undefined);
  watch.forHost.mockResolvedValue([]);
  page = { port: await listen(http.createServer(answer)) };
  forward.mockImplementation(async () => ({ bindPort: page.port }));

  const upgrades = new Map<
    string,
    (req: http.IncomingMessage, socket: Duplex, head: Buffer) => void
  >();
  const ctx = {
    id: "web-endpoint",
    currentActor: () => actor,
    log: { warn, error: vi.fn() },
    kv: {
      get: async (key: string) => kv.get(key),
      set: async (key: string, value: unknown) => void kv.set(key, value),
    },
    rbac: {
      require:
        () =>
        (
          _req: express.Request,
          res: express.Response,
          next: express.NextFunction,
        ) => {
          if (actor && access.use.has(actor)) next();
          else res.status(403).json({ error: "Forbidden" });
        },
      hasFor: async (userId: string) => access.use.has(userId),
    },
    hosts: {
      checkAccess: async (id: number, level: string) => ({
        hasAccess:
          id === HOST.id &&
          level === "connect" &&
          access.host.has(actor ?? "u1"),
      }),
      get: async () => HOST,
    },
    settings: {
      get: async (key: string) => adminSettings[key],
      getHost: async (_id: number, key: string) => hostSettings[key],
    },
    audit: { record: audit },
    ws: {
      upgrade: (
        path: string,
        handler: never,
        options: { public?: boolean },
      ) => {
        expect(options.public).toBe(true);
        upgrades.set(path, handler);
      },
    },
    disposables: { add: (fn: () => void) => cleanups.unshift(fn) },
  } as unknown as FeatureContext;

  const router = express.Router();
  registerRoutes(router, {
    ctx,
    tunnels: () => ({ forward, listener: tunnelAt }) as never,
    desktop: {
      available: () => desktopAvailable,
      request: desktopRequest,
    },
    hasSsh: async () => ssh,
    watch,
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as { sessionId?: string }).sessionId = `login-${actor}`;
    next();
  });
  app.use(BASE, router);
  const server = http.createServer(app);
  server.on("upgrade", (req, socket, head) =>
    upgrades.get("/socket")?.(req, socket as Duplex, head),
  );
  base = `http://127.0.0.1:${await listen(server)}`;
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function post(path: string, body: Settings = {}) {
  const res = await fetch(`${base}${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ hostId: 7, endpointId: "e1", ...body }),
  });
  return { status: res.status, body: (await res.json()) as Settings };
}
const launch = (body?: Settings) => post("/launch", body);
const show = (path: unknown, init: RequestInit = {}) =>
  fetch(`${base}${BASE}${String(path)}`, { headers: FRAME, ...init });

describe("opening a page in a browser", () => {
  it("goes over SSH to the host's own port, on loopback only", async () => {
    const { status, body } = await launch();
    expect(status).toBe(200);
    expect(body).toEqual({
      mode: "page",
      ticket: expect.stringMatching(/^[\w-]{32}$/),
      path: `/p/${String(body.ticket)}`,
      start: "/ui/",
    });
    expect(forward).toHaveBeenCalledWith(
      7,
      { targetHost: "127.0.0.1", targetPort: 8006, bindHost: "127.0.0.1" },
      { name: expect.stringContaining("e1"), idleTimeoutMs: 600_000 },
    );
    const res = await show(`${String(body.path)}/ui/`);
    expect(await res.text()).toContain("the page");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("content-security-policy")).toMatch(
      /^sandbox (?!.*same-origin)/,
    );
    expect(served[0].headers.host).toBe("127.0.0.1:8006");
  });

  it("writes who opened what in the audit log", async () => {
    await launch();
    expect(audit).toHaveBeenCalledExactlyOnceWith({
      action: "web_page_open",
      resourceType: "host",
      resourceId: "7",
      resourceName: "Proxmox",
      details: "ssh port 8006",
      success: true,
    });
  });

  it("takes the target from the saved page, never the request", async () => {
    await launch({
      port: 22,
      targetHost: "10.0.0.1",
      bindHost: "0.0.0.0",
      url: "http://10.0.0.1/",
      access: "direct",
    });
    expect(forward.mock.calls[0][1]).toEqual({
      targetHost: "127.0.0.1",
      targetPort: 8006,
      bindHost: "127.0.0.1",
    });
  });

  it("gives a reload the same ticket, and another person another one", async () => {
    const first = (await launch()).body.ticket;
    expect((await launch()).body.ticket).toBe(first);
    actor = "u2";
    const second = (await launch()).body.ticket;
    expect(second).not.toBe(first);
    // An edited page is another target.
    setPages(endpoint({ port: 8007 }));
    expect((await launch()).body.ticket).not.toBe(second);
  });

  it("uses the address of Termix only when it is one", async () => {
    const at = async (value: unknown) => {
      const { body } = await launch({ base: value });
      return (await show(`${String(body.path)}/`)).text();
    };
    expect(await at("/termix/plugin-api/web-endpoint")).toContain(
      '<base data-termix href="/termix/plugin-api/web-endpoint/p/',
    );
    for (const bad of [
      "//evil.test/plugin-api/web-endpoint",
      "/a/../plugin-api/web-endpoint",
      '/"><script>/plugin-api/web-endpoint',
      5,
    ]) {
      expect(await at(bad)).toContain(
        '<base data-termix href="/plugin-api/web-endpoint/p/',
      );
    }
  });

  it("opens the tunnel again when it closed under an open page", async () => {
    const first = http.createServer(answer);
    page = { port: await listen(first) };
    const { body } = await launch();
    first.closeAllConnections();
    await new Promise((done) => first.close(done));
    page = { port: await listen(http.createServer(answer)) };
    const res = await show(`${String(body.path)}/ui/`);
    expect(res.status).toBe(200);
    expect(forward).toHaveBeenCalledTimes(2);
  });

  it("hands a page the browser gets itself straight to it", async () => {
    setPages(endpoint({ access: "direct", scheme: "https" }));
    expect((await launch()).body).toEqual({
      mode: "direct",
      url: "https://nas.lan:8006/ui/",
    });
    expect(forward).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledOnce();
  });
});

describe("who may open a page", () => {
  it("needs connect access, the permission and a login", async () => {
    access.host.delete("u1");
    expect(await launch()).toEqual({
      status: 404,
      body: { error: "Host not found" },
    });
    access.host.add("u1");
    access.use.delete("u1");
    expect((await launch()).status).toBe(403);
    actor = null;
    access.use.add("u1");
    expect((await launch()).status).toBe(403);
    expect(forward).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("only opens pages the host has and has turned on", async () => {
    expect((await launch({ endpointId: "other" })).body.code).toBe("no-page");
    hostSettings.enableWebUi = false;
    expect((await launch()).status).toBe(404);
    expect((await launch({ hostId: 8 })).status).toBe(404);
    for (const bad of [
      { hostId: "x" },
      { hostId: -1 },
      { endpointId: 5 },
      { endpointId: null },
    ]) {
      expect((await launch(bad)).status).toBe(400);
    }
  });

  it("asks the connect policy and passes its answer on", async () => {
    const body = { error: "Ask first", code: "access-required" };
    policy.assertConnectAllowed.mockRejectedValueOnce({ body });
    expect(await launch()).toEqual({ status: 403, body });
    expect(policy.assertConnectAllowed).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        hostId: 7,
        purpose: "web-page",
        origin: "web-endpoint",
      }),
    );
    expect(forward).not.toHaveBeenCalled();
    policy.assertConnectAllowed.mockRejectedValueOnce(new Error("db: secret"));
    expect(await launch()).toEqual({
      status: 500,
      body: { error: "Could not open the page" },
    });
  });

  it("counts access taken away at once, for sockets too", async () => {
    const { body } = await launch();
    const path = `${String(body.path)}/`;
    expect((await show(path)).status).toBe(200);
    // The page's requests have no login: the ticket's own person is asked.
    access.use.delete("u1");
    expect((await show(path)).status).toBe(403);
    access.use.add("u1");
    access.host.delete("u1");
    actor = null;
    expect((await show(path)).status).toBe(403);
    const socket = new WebSocket(
      `${base.replace("http", "ws")}/plugin-ws/web-endpoint/socket?ticket=${String(body.ticket)}&path=/`,
    );
    const refused = await new Promise((done) => socket.on("error", done));
    expect(String(refused)).toContain("403");
    expect(served).toHaveLength(1);
  });

  it("passes sockets through for an open page", async () => {
    const server = http.createServer(answer);
    new WebSocketServer({ server }).on("connection", (socket, req) =>
      socket.send(`${req.url} ${req.headers.host}`),
    );
    page = { port: await listen(server) };
    const { ticket } = (await launch()).body;
    const socket = new WebSocket(
      `${base.replace("http", "ws")}/x?ticket=${String(ticket)}&path=/live`,
    );
    const said = await new Promise((done, fail) => {
      socket.on("message", (data) => done(String(data)));
      socket.on("error", fail);
    });
    expect(said).toBe("/live 127.0.0.1:8006");
    socket.terminate();
  });
});

describe("connecting without SSH", () => {
  it("is refused until an admin allows it", async () => {
    ssh = false;
    expect(await launch()).toMatchObject({
      status: 403,
      body: { code: "server-targets-off" },
    });
    ssh = true;
    setPages(endpoint({ termixRoute: "direct" }));
    expect((await launch()).status).toBe(403);
    adminSettings.allowServerTargets = "yes";
    expect((await launch()).status).toBe(403);
    expect(audit).not.toHaveBeenCalled();
    expect(manifest.contributes.settings?.admin?.[0]).toMatchObject({
      key: "allowServerTargets",
      default: false,
    });
  });

  it("never reaches this server itself or cloud metadata", async () => {
    adminSettings.allowServerTargets = true;
    setPages(endpoint({ termixRoute: "direct" }));
    const ip = HOST.ip;
    try {
      for (const own of [
        "127.0.0.1",
        "169.254.169.254",
        "localhost",
        "0.0.0.0",
      ]) {
        HOST.ip = own;
        const { status, body } = await launch();
        expect(status).toBe(502);
        expect(body).toEqual({
          error: "The host is unreachable",
          code: "unreachable",
        });
      }
    } finally {
      HOST.ip = ip;
    }
    expect(forward).not.toHaveBeenCalled();
  });

  it("uses SSH when the page asks for it, whatever the host has", async () => {
    ssh = false;
    setPages(endpoint({ access: "tunnel" }));
    expect((await launch()).status).toBe(200);
    setPages(endpoint({ termixRoute: "tunnel" }));
    expect((await launch()).status).toBe(200);
    expect(forward).toHaveBeenCalledTimes(2);
  });
});

describe("when the connect fails", () => {
  it("answers with plain words and logs the rest", async () => {
    const say = async (message: string) => {
      forward.mockRejectedValueOnce(new Error(message));
      return (await launch()).body.error;
    };
    expect(await say("connect ECONNREFUSED, connection refused by /x")).toBe(
      "Connection refused",
    );
    expect(await say("All configured authentication methods failed")).toBe(
      "Authentication failed",
    );
    expect(await say("Timed out while waiting for handshake")).toBe(
      "Timed out",
    );
    expect(await say("getaddrinfo ENOTFOUND nas")).toBe(
      "Could not resolve the host",
    );
    for (const [code, message] of [
      ["host-key-new", HOST_KEY_MESSAGES.HOST_KEY_UNVERIFIED],
      ["host-key-changed", HOST_KEY_MESSAGES.HOST_KEY_CHANGED],
    ]) {
      forward.mockRejectedValueOnce(new Error(message));
      expect((await launch()).body).toEqual({ error: message, code });
    }
    expect(await say("secret detail")).toBe("The host is unreachable");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("secret detail"));
    expect(audit).not.toHaveBeenCalled();
  });

  it("shares one connect between tabs that open together", async () => {
    let done = (_: unknown) => {};
    forward.mockImplementationOnce(
      () => new Promise((resolve) => (done = resolve)),
    );
    const both = [launch(), launch()];
    await vi.waitFor(() => expect(forward).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    done({ bindPort: page.port });
    const [a, b] = await Promise.all(both);
    expect(a.body.ticket).toBe(b.body.ticket);
    expect(forward).toHaveBeenCalledOnce();
  });
});

describe("a certificate a browser would warn about", () => {
  let one: { certificate: string; privateKey: string };
  let two: typeof one;
  beforeAll(async () => {
    [one, two] = [
      await selfSignedPair("nas.lan"),
      await selfSignedPair("nas.lan"),
    ];
  });
  const serve = async (pair: typeof one) => {
    page = {
      port: await listen(
        https.createServer(
          { key: pair.privateKey, cert: pair.certificate },
          answer,
        ),
      ),
    };
  };

  it("asks once and remembers that certificate only", async () => {
    await serve(one);
    setPages(
      endpoint({ scheme: "https" }),
      endpoint({ scheme: "https", id: "e2" }),
    );
    const asked = await launch();
    expect(asked.status).toBe(409);
    expect(audit).not.toHaveBeenCalled();
    const { fingerprint } = asked.body.certificate as { fingerprint: string };
    expect(asked.body).toMatchObject({
      code: "certificate",
      certificate: { subject: "nas.lan", issuer: "nas.lan", changed: false },
    });
    expect((await launch({ trust: "AA:BB" })).status).toBe(409);
    expect((await launch({ trust: true })).status).toBe(409);

    const opened = await launch({ trust: fingerprint });
    expect(opened.status).toBe(200);
    const res = await show(`${String(opened.body.path)}/`);
    expect(await res.text()).toContain("the page");
    expect((await launch()).status).toBe(200);
    // Not for another page or person.
    expect((await launch({ endpointId: "e2" })).status).toBe(409);
    actor = "u2";
    expect((await launch()).status).toBe(409);
    actor = "u1";

    await serve(two);
    const changed = await launch();
    expect(changed.status).toBe(409);
    expect(changed.body.certificate).toMatchObject({ changed: true });
    // An open page does not go on to a server with another one either.
    const gone = await show(`${String(opened.body.path)}/`, {
      headers: { ...FRAME, connection: "close" },
    });
    expect([200, 502]).toContain(gone.status);
  });

  it("is asked about for a 26.12 page that ignored it", async () => {
    await serve(one);
    setPages(endpoint({ scheme: "https", ignoreCert: true }));
    expect((await launch()).status).toBe(409);
  });

  it("keeps the end date of a saved page someone opens", async () => {
    await serve(one);
    setPages(endpoint({ scheme: "https" }));
    const asked = await launch();
    // Not until the person goes through with it.
    expect(watch.seen).not.toHaveBeenCalled();
    const { fingerprint } = asked.body.certificate as { fingerprint: string };
    await launch({ trust: fingerprint });
    expect(watch.seen).toHaveBeenCalledExactlyOnceWith(
      7,
      "e1",
      expect.objectContaining({ fingerprint, validTo: expect.any(String) }),
    );
  });

  it("opens the page when its date cannot be kept", async () => {
    await serve(one);
    setPages(endpoint({ scheme: "https" }));
    watch.seen.mockRejectedValue(new Error("no database"));
    const asked = await launch();
    const { fingerprint } = asked.body.certificate as { fingerprint: string };
    expect((await launch({ trust: fingerprint })).status).toBe(200);
  });
});

describe("the certificate dates of a host", () => {
  const read = async (hostId: number | string) => {
    const res = await fetch(`${base}${BASE}/certificates/${hostId}`);
    return { status: res.status, body: (await res.json()) as Settings };
  };

  it("are told to someone who can connect to it", async () => {
    const known = { endpointId: "e1", validFrom: 1, validTo: 2, seenAt: 3 };
    watch.forHost.mockResolvedValue([known]);
    expect(await read(7)).toEqual({
      status: 200,
      body: { certificates: [known] },
    });
    expect(watch.forHost).toHaveBeenCalledWith(7);
  });

  it("are not told to anyone else", async () => {
    actor = "u3";
    expect((await read(7)).status).toBe(403);
    actor = "u1";
    access.host.delete("u1");
    expect((await read(7)).status).toBe(404);
    expect((await read("x")).status).toBe(404);
    expect(watch.forHost).not.toHaveBeenCalled();
  });
});

describe("signing in to a page", () => {
  it("keeps the login with the person's own ticket", async () => {
    const { body } = await launch();
    const login = { ticket: body.ticket, username: "root", password: "pw" };
    expect(await post("/sign-in", login)).toEqual({
      status: 200,
      body: { success: true },
    });
    await show(`${String(body.path)}/`);
    expect(served[0].headers.authorization).toBe(`Basic ${btoa("root:pw")}`);

    actor = "u2";
    expect((await post("/sign-in", login)).status).toBe(404);
    expect((await post("/sign-in", { ...login, ticket: "x" })).status).toBe(
      404,
    );
    for (const bad of [
      { ...login, ticket: 5 },
      { ...login, password: null },
      { ...login, username: "x".repeat(2000) },
    ]) {
      expect((await post("/sign-in", bad)).status).toBe(400);
    }
    actor = null;
    access.use = new Set();
    expect((await post("/sign-in", login)).status).toBe(403);
  });
});

describe("in the desktop app", () => {
  beforeEach(() => {
    desktopAvailable = true;
  });

  it("grants its own web view the saved page and nothing else", async () => {
    const { body } = await launch({ url: "https://evil.test/" });
    expect(body).toEqual({
      mode: "view",
      grant: expect.stringMatching(/^\w{48}$/),
    });
    expect(desktopRequest).toHaveBeenCalledExactlyOnceWith("web-view-grant", {
      grant: body.grant,
      pluginId: "web-endpoint",
      url: `http://127.0.0.1:${page.port}/ui/`,
      certificate: null,
      downloads: true,
      userId: "u1",
      expiresAt: expect.any(Number),
    });
    expect(forward.mock.calls[0][2]).toMatchObject({
      idleTimeoutMs: 3_600_000,
    });
  });

  it("reaches the host itself without SSH, with no admin setting", async () => {
    ssh = false;
    await launch();
    setPages(endpoint({ access: "direct" }));
    await launch();
    for (const [, grant] of desktopRequest.mock.calls) {
      expect((grant as Settings).url).toBe("http://nas.lan:8006/ui/");
    }
    expect(forward).not.toHaveBeenCalled();
  });

  it("opens a window of its own", async () => {
    expect((await post("/open-window")).body).toEqual({ mode: "window" });
    expect(desktopRequest).toHaveBeenCalledWith("open-isolated-window", {
      url: `http://127.0.0.1:${page.port}/ui/`,
      title: "Proxmox",
      certificate: null,
      downloads: true,
    });
    desktopAvailable = false;
    expect((await post("/open-window")).status).toBe(400);
  });
});

describe("pages saved by the Web Endpoint plugin in 26.12", () => {
  // As the plugin's own form saved them.
  const SAVED = [
    {
      id: "a",
      label: "Direct",
      scheme: "https",
      port: 8006,
      path: "/",
      access: "direct",
      render: "external",
      ignoreCert: true,
    },
    {
      id: "b",
      label: "Tunnel",
      scheme: "http",
      port: 80,
      path: "/admin",
      access: "tunnel",
      render: "embedded",
      ignoreCert: false,
      bindHost: "0.0.0.0",
      localPort: 38080,
    },
    {
      id: "c",
      label: "Termix",
      scheme: "http",
      port: 3000,
      path: "/",
      access: "termix",
      render: "embedded",
      ignoreCert: false,
    },
    {
      id: "d",
      label: "Termix tunnel",
      scheme: "http",
      port: 3001,
      path: "/",
      access: "termix",
      render: "external",
      ignoreCert: false,
      termixRoute: "tunnel",
    },
  ];

  it("open without edits, also when stored as text", async () => {
    for (const stored of [
      { endpoints: SAVED },
      JSON.stringify({ endpoints: SAVED }),
    ]) {
      hostSettings = { enableWebUi: true, webUiConfig: stored };
      const modes = [];
      for (const { id } of SAVED) {
        const { status, body } = await launch({ endpointId: id });
        expect(status).toBe(200);
        modes.push(body.mode);
      }
      expect(modes).toEqual(["direct", "page", "page", "page"]);
    }
    // A tunnel 26.12 opened to the network stays on this machine now.
    for (const [, target] of forward.mock.calls) {
      expect(target).toMatchObject({ bindHost: "127.0.0.1" });
      expect(target).not.toHaveProperty("bindPort", 38080);
    }
  });

  it("keep the plugin's id, settings and permission", () => {
    expect(manifest.id).toBe("web-endpoint");
    expect(manifest.contributes.settings?.host).toMatchObject({
      enableKey: "enableWebUi",
      fields: [{ key: "webUiConfig" }],
    });
    expect(manifest.contributes.permissions?.map(({ name }) => name)).toEqual([
      "use",
    ]);
  });
});

describe("the page of a running tunnel", () => {
  const request = { endpointId: "tunnel:7::0::nas::80", scheme: "http" };
  const listener = () => ({
    on: "server",
    hostId: 7,
    address: "127.0.0.1",
    port: page.port,
  });

  it("is served from the tunnel's own port on this server", async () => {
    tunnelAt.mockResolvedValue(listener());
    const { status, body } = await launch(request);
    expect(status).toBe(200);
    expect(tunnelAt).toHaveBeenCalledWith("7::0::nas::80");
    // No second forward, and the port is the tunnel's, not the client's.
    expect(forward).not.toHaveBeenCalled();
    const shown = await show(body.path);
    expect(await shown.text()).toContain("the page");
    expect(served.at(-1)?.headers.host).toBe(`127.0.0.1:${page.port}`);
  });

  it("goes over SSH when the tunnel listens on a host", async () => {
    tunnelAt.mockResolvedValue({ ...listener(), on: "host", port: 9000 });
    expect((await launch(request)).status).toBe(200);
    expect(forward).toHaveBeenCalledWith(
      7,
      { targetHost: "127.0.0.1", targetPort: 9000, bindHost: "127.0.0.1" },
      expect.anything(),
    );
  });

  it("is not there for a tunnel that is down or on another host", async () => {
    tunnelAt.mockResolvedValue(null);
    expect((await launch(request)).body.code).toBe("no-page");
    tunnelAt.mockResolvedValue({ ...listener(), hostId: 8 });
    expect((await launch(request)).body.code).toBe("no-page");
  });

  it("needs access to the host", async () => {
    tunnelAt.mockResolvedValue(listener());
    access.host.clear();
    expect((await launch(request)).status).toBe(404);
  });
});
