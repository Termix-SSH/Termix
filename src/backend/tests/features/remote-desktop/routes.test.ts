import http from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Router } from "express";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
  type MockInstance,
} from "vitest";
import { setRunningTunnelsAccess } from "../../../features/tunnels/service.js";
import {
  createMockCtx,
  type MockPluginContext,
} from "../../../plugins/sdk/testing.js";
import type { PluginProtocolTarget } from "../../../plugins/sdk/backend.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import { manifest as manifestJson } from "../../../features/remote-desktop/manifest.js";
import { activate } from "../../../features/remote-desktop/activate.js";
import { featureContextOf } from "../../fixtures/feature-context.js";
import {
  GuacamoleTokenService,
  type GuacamoleToken,
} from "../../../features/remote-desktop/token-service.js";
import {
  GATEWAY_CAN_ASK,
  GATEWAY_CERTIFICATE,
  GATEWAY_CONSENT,
  GATEWAY_DIAL_HOST,
  GATEWAY_DIAL_PORT,
} from "../../../features/remote-desktop/engine/worker/rdp/gateway/settings.js";
import {
  HOST_CAN_ASK,
  HOST_CERTIFICATES,
} from "../../../features/remote-desktop/engine/worker/rdp/host-certificate.js";
import { recording } from "../../fixtures/recording.js";
import {
  setWakeOnLan,
  type WakeStep,
} from "../../../features/wake-on-lan/waker.js";

const who = vi.hoisted(() => ({ admin: false }));
vi.mock("../../../rbac/permission-manager.js", async (original) => ({
  ...(await original<object>()),
  PermissionManager: {
    getInstance: () => ({ isAdmin: async () => who.admin }),
  },
}));
vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);

const manifest = manifestJson as unknown as PluginManifest;

// Only the service that made a token opens it, so remember which one did.
let minted: MockInstance;
beforeEach(() => {
  minted = vi.spyOn(GuacamoleTokenService.prototype, "encryptToken");
});
const openToken = (token: string): GuacamoleToken | null =>
  (minted.mock.contexts.at(-1) as GuacamoleTokenService).verifyToken(token);

function target(
  overrides: Partial<PluginProtocolTarget["auth"]> = {},
): PluginProtocolTarget {
  return {
    host: {
      id: 7,
      name: "Win box",
      ip: "10.0.0.7",
      port: 22,
      ownerUserId: "user-1",
      jumpHosts: [],
    },
    shared: false,
    auth: {
      authType: "direct",
      username: "admin",
      password: "secret",
      fields: { domain: "CORP" },
      ...overrides,
    },
  };
}

interface Server {
  mock: MockPluginContext;
  request: (
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<{ status: number; body: any }>;
  close: () => Promise<void>;
}

let server: Server | null = null;

beforeEach(() => recording.reset());

afterEach(async () => {
  await server?.close();
  server = null;
});

async function start(
  options: {
    protocolTargets?: Record<string, PluginProtocolTarget>;
    services?: Record<string, object>;
    permissions?: string[];
  } = {},
): Promise<Server> {
  let router: Router | null = null;
  const mock = createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    router: () => (router = express.Router()),
    protocolTargets: options.protocolTargets,
    services: options.services,
    permissions: options.permissions,
    hosts: [
      {
        id: 7,
        userId: "user-1",
        name: "Win box",
        ip: "10.0.0.7",
        port: 22,
        username: "admin",
        tags: null,
        folder: null,
        authType: "password",
      },
    ],
  });
  await activate(await featureContextOf(mock));

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    mock.setActor(req.header("x-test-user") ?? "user-1");
    next();
  });
  app.use((req, res, next) => router!(req, res, next));
  const httpServer = http.createServer(app);
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  const { port } = httpServer.address() as AddressInfo;

  return {
    mock,
    async request(method, path, body) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: body ? { "content-type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    },
    async close() {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      for (const dispose of [...mock.disposals].reverse()) await dispose();
    },
  };
}

describe("waking a host before it connects", () => {
  const ask = vi.fn<(...args: unknown[]) => Promise<WakeStep>>();
  const connect = (extra: object = {}) =>
    server!.request("POST", "/connect-host/7", { protocol: "rdp", ...extra });

  beforeEach(async () => {
    ask.mockReset();
    setWakeOnLan({ beforeConnect: ask } as never);
    server = await start({ protocolTargets: { "7:rdp": target() } });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
  });
  afterEach(() => setWakeOnLan(null));

  it("asks a client that can wait to come back", async () => {
    ask.mockResolvedValueOnce({ waking: true, sent: true });
    expect(await connect({ canWait: true })).toEqual({
      status: 202,
      body: { waking: true },
    });
    expect(ask).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ port: 3389, checkable: true }),
    );
    ask.mockResolvedValueOnce({ waking: false });
    const up = await connect({ canWait: true });
    expect(up.status).toBe(200);
    expect(up.body).not.toHaveProperty("wakeProblem");
  });

  it("holds a client that can't", async () => {
    ask
      .mockResolvedValueOnce({ waking: true, sent: true })
      .mockResolvedValueOnce({ waking: false });
    expect((await connect()).status).toBe(200);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("connects anyway and says why it could not wake it", async () => {
    ask.mockResolvedValueOnce({ waking: false, problem: "It is gone" });
    expect(await connect({ canWait: true })).toMatchObject({
      status: 200,
      body: { wakeProblem: "It is gone" },
    });
  });

  it("does not wait for a host behind a gateway, or pass old settings on", async () => {
    ask.mockResolvedValueOnce({ waking: false, sent: true });
    await server!.mock.ctx.settings.setHost(7, "guacamoleConfig", {
      "gateway-hostname": "gw.example.com",
      "wol-send-packet": true,
      "wol-mac-addr": "aa:bb:cc:dd:ee:ff",
    });
    const { body } = await connect();
    expect(ask).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ checkable: false }),
    );
    const settings = openToken(body.token)!.connection.settings;
    expect(Object.keys(settings).filter((k) => k.startsWith("wol"))).toEqual(
      [],
    );
  });
});

describe("a Telnet host at the Termix server itself (GHSA-m4fv-cg55-6hxj)", () => {
  afterEach(() => (who.admin = false));

  const open = async (ip: string, jumpHosts: { hostId: number }[] = []) => {
    const saved = target();
    Object.assign(saved.host, { ip, jumpHosts });
    server = await start({ protocolTargets: { "7:telnet": saved } });
    await server.mock.ctx.settings.setHost(7, "enableTelnet", true);
    const answer = await server.request("POST", "/connect-host/7", {
      protocol: "telnet",
    });
    return {
      ...answer,
      settings:
        answer.status === 200
          ? openToken(answer.body.token)?.connection.settings
          : undefined,
    };
  };

  it.each(["127.0.0.1", "localhost", "::1", "0.0.0.0", "169.254.169.254"])(
    "is refused at %s",
    async (ip) => {
      expect(await open(ip)).toMatchObject({
        status: 400,
        body: { error: expect.stringContaining("Only an admin") },
      });
    },
  );

  it("opens for an admin", async () => {
    who.admin = true;
    expect((await open("127.0.0.1")).status).toBe(200);
  });

  it("dials the address that was checked", async () => {
    expect((await open("10.0.0.9")).settings).toMatchObject({
      hostname: "10.0.0.9",
      "termix-dial-address": "10.0.0.9",
    });
  });
});

describe("POST /connect-host/:hostId", () => {
  it("mints a token from the resolved login and the host's own settings", async () => {
    server = await start({ protocolTargets: { "7:rdp": target() } });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    await server.mock.ctx.settings.setHost(7, "rdpPort", 3390);
    await server.mock.ctx.settings.setHost(7, "rdpSecurity", "nla");
    await server.mock.ctx.settings.setHost(7, "guacamoleConfig", {
      "color-depth": 16,
      "enable-wallpaper": "auto",
    });

    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
    });

    expect(response.status).toBe(200);
    expect(response.body.termixConnectId).toEqual(expect.any(String));
    const token = openToken(response.body.token);
    expect(token?.connection.settings).toMatchObject({
      hostname: "10.0.0.7",
      port: 3390,
      username: "admin",
      password: "secret",
      domain: "CORP",
      security: "nla",
      "color-depth": 16,
    });
    expect(token?.connection.settings).not.toHaveProperty("enable-wallpaper");
    expect(token?.termixMeta).toMatchObject({
      hostId: 7,
      hostName: "Win box",
      protocol: "rdp",
    });
    expect(server.mock.audits.at(-1)).toMatchObject({
      action: "rdp_connect",
      success: true,
    });
  });

  it("puts the host's display settings under its own connection settings", async () => {
    server = await start({ protocolTargets: { "7:rdp": target() } });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    await server.mock.ctx.settings.setHost(7, "guacamoleConfig", {
      "color-depth": 32,
    });
    // What the host follows from its defaults.
    await server.mock.ctx.settings.setHost(7, "colorDepth", "16");
    await server.mock.ctx.settings.setHost(7, "disableCopy", "on");

    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
    });
    const settings = openToken(response.body.token)?.connection.settings;
    expect(settings?.["color-depth"]).toBe(32);
    expect(settings?.["disable-copy"]).toBe(true);
  });

  it("says what the page may do, and passes a VNC size on", async () => {
    server = await start({
      protocolTargets: { "7:rdp": target(), "7:vnc": target() },
    });
    const { settings } = server.mock.ctx;
    await settings.setHost(7, "enableRdp", true);
    await settings.setHost(7, "enableVnc", true);
    await settings.setHost(7, "rdpSecurity", "rdp");
    await settings.setHost(7, "guacamoleConfig", {
      width: "1600",
      height: "900",
      "disable-copy": true,
      "enable-drive": "true",
      "enable-touch": true,
      "server-layout": "de-de-qwertz",
    });
    const rdp = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
    });
    expect(rdp.body.limits).toEqual({
      copy: false,
      download: true,
      upload: true,
      drive: true,
    });
    const rdpSettings = openToken(rdp.body.token)!.connection.settings;
    expect(rdpSettings.security).toBe("any");
    expect(rdpSettings["server-layout"]).toBe("de-de-qwertz");
    expect(rdpSettings).not.toHaveProperty("enable-touch");
    expect(rdpSettings).not.toHaveProperty("fixed-size");

    const vnc = await server.request("POST", "/connect-host/7", {
      protocol: "vnc",
    });
    const vncSettings = openToken(vnc.body.token)!.connection.settings;
    expect(vncSettings["fixed-size"]).toBe("1600x900");
    expect(vncSettings).not.toHaveProperty("server-layout");
  });

  it("uses the prompted login when the host asks at connect time", async () => {
    server = await start({
      protocolTargets: { "7:rdp": target({ authType: "none", username: "" }) },
    });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);

    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
      promptedUsername: "bob",
      promptedPassword: "pw",
      promptedDomain: "",
    });
    const settings = openToken(response.body.token)?.connection.settings;
    expect(settings).toMatchObject({ username: "bob", password: "pw" });
  });

  it("opens an ARD host as vnc and keeps ard in the session meta", async () => {
    server = await start({
      protocolTargets: { "7:ard": target({ username: "mac" }) },
    });
    await server.mock.ctx.settings.setHost(7, "enableArd", true);
    await server.mock.ctx.settings.setHost(7, "ardPort", 5901);

    const response = await server.request("POST", "/connect-host/7", {
      protocol: "ard",
    });
    expect(response.status).toBe(200);
    const token = openToken(response.body.token);
    expect(token?.connection.type).toBe("vnc");
    expect(token?.connection.settings).toMatchObject({
      hostname: "10.0.0.7",
      port: 5901,
      username: "mac",
      password: "secret",
    });
    expect(token?.termixMeta?.protocol).toBe("ard");
  });

  it("refuses ARD while the host has it switched off", async () => {
    server = await start({ protocolTargets: { "7:ard": target() } });
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "ard",
    });
    expect(response.status).toBe(400);
  });

  it("mints an ARD quick-connect token as a vnc connection", async () => {
    server = await start();
    const response = await server.request("POST", "/token", {
      type: "ard",
      hostname: "10.0.0.9",
      username: "mac",
      password: "pw",
    });
    expect(response.status).toBe(200);
    const token = openToken(response.body.token);
    expect(token?.connection.type).toBe("vnc");
    expect(token?.connection.settings).toMatchObject({
      hostname: "10.0.0.9",
      port: 5900,
      username: "mac",
    });
  });

  it("refuses a quick connect to the server itself or link-local", async () => {
    server = await start();
    for (const hostname of [
      "127.0.0.1",
      "localhost",
      "169.254.169.254",
      "[::1]",
    ]) {
      const response = await server.request("POST", "/token", {
        type: "telnet",
        hostname,
      });
      expect(response.status, hostname).toBe(400);
      expect(response.body.token).toBeUndefined();
    }
  });

  it("pins the checked address and ignores one the caller sends", async () => {
    server = await start();
    const response = await server.request("POST", "/token", {
      type: "vnc",
      hostname: "10.0.0.9",
      "termix-dial-address": "127.0.0.1",
    });
    expect(response.status).toBe(200);
    const token = openToken(response.body.token);
    expect(token?.connection.settings).toMatchObject({
      hostname: "10.0.0.9",
      "termix-dial-address": "10.0.0.9",
    });
  });

  it("checks a quick connect's gateway and KDC proxy too", async () => {
    server = await start();
    for (const extra of [
      { "gateway-hostname": "127.0.0.1" },
      { "kdc-url": "https://127.0.0.1/KdcProxy" },
      { "kdc-url": "169.254.169.254" },
    ]) {
      const response = await server.request("POST", "/token", {
        type: "rdp",
        hostname: "10.0.0.9",
        ...extra,
      });
      expect(response.status, JSON.stringify(extra)).toBe(400);
    }
    const allowed = await server.request("POST", "/token", {
      type: "rdp",
      hostname: "10.0.0.9",
      "gateway-hostname": "10.0.0.1",
    });
    expect(allowed.status).toBe(200);
  });

  it("dials only the gateway of a quick connect, which looks the host up", async () => {
    server = await start();
    const fingerprint = "a".repeat(64);
    const response = await server.request("POST", "/token", {
      type: "rdp",
      hostname: "desktop.only-inside.invalid",
      "gateway-hostname": "10.0.0.1",
      "gateway-port": 8443,
      gatewayCertificate: fingerprint,
      gatewayConsent: "not a digest",
      canAnswerGateway: true,
      "termix-gateway-dial-host": "127.0.0.1",
    });
    expect(response.status).toBe(200);
    const settings = openToken(response.body.token)?.connection.settings;
    expect(settings).toMatchObject({
      hostname: "desktop.only-inside.invalid",
      "gateway-hostname": "10.0.0.1",
      "gateway-port": 8443,
      [GATEWAY_DIAL_HOST]: "10.0.0.1",
      [GATEWAY_CERTIFICATE]: fingerprint,
      [GATEWAY_CAN_ASK]: "true",
    });
    expect(settings).not.toHaveProperty(GATEWAY_CONSENT);
    expect(settings).not.toHaveProperty("termix-dial-address");
  });

  it("opens a saved credential for a quick connect on the server", async () => {
    server = await start();
    const credentials = server.mock.ctx.credentials as unknown as Record<
      string,
      unknown
    >;
    const resolveLogin = vi.fn(async (id: number) =>
      id === 4 ? { username: "admin", password: "s3cret" } : null,
    );
    credentials.resolveLogin = resolveLogin;
    const response = await server.request("POST", "/token", {
      type: "rdp",
      hostname: "10.0.0.9",
      username: "ignored",
      credentialId: 4,
    });
    expect(response.status).toBe(200);
    const token = openToken(response.body.token);
    expect(token?.connection.settings).toMatchObject({
      username: "admin",
      password: "s3cret",
    });
    expect(
      (
        await server.request("POST", "/token", {
          type: "rdp",
          hostname: "10.0.0.9",
          credentialId: 9,
        })
      ).status,
    ).toBe(404);
  });

  it("starts a quick connect view only when asked or by the user's default, never the other way", async () => {
    server = await start();
    const mint = async (body: Record<string, unknown>) => {
      const response = await server!.request("POST", "/token", {
        type: "vnc",
        hostname: "10.0.0.9",
        ...body,
      });
      return openToken(response.body.token)?.connection.settings;
    };
    expect((await mint({}))?.["termix-view-only"]).toBeUndefined();
    expect((await mint({ viewOnly: true }))?.["termix-view-only"]).toBe("true");
    await server.mock.ctx.settings.setUser(
      "user-1",
      "quickConnectViewOnly",
      true,
    );
    expect(
      (await mint({ "termix-view-only": "false" }))?.["termix-view-only"],
    ).toBe("true");
  });

  it("refuses a protocol the host has switched off", async () => {
    server = await start({ protocolTargets: { "7:vnc": target() } });
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "vnc",
    });
    expect(response.status).toBe(400);
  });

  it("answers 404 when the caller cannot reach the host", async () => {
    server = await start();
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
    });
    expect(response.status).toBe(404);
  });

  it("refuses everything while an admin has turned it off", async () => {
    server = await start({ protocolTargets: { "7:rdp": target() } });
    await server.mock.ctx.settings.set("enabled", false);
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);

    expect(
      (await server.request("POST", "/connect-host/7", { protocol: "rdp" }))
        .status,
    ).toBe(403);
    expect(
      (
        await server.request("POST", "/token", {
          type: "rdp",
          hostname: "10.0.0.9",
        })
      ).status,
    ).toBe(403);
    const status = await server.request("GET", "/status?probe=0");
    expect(status.body.enabled).toBe(false);
  });

  it("leaves the recording to the built-in engine", async () => {
    recording.policy.on = true;
    server = await start({ protocolTargets: { "7:rdp": target() } });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
    });
    expect(response.body.recorded).toBe(false);
  });
});

describe("RustDesk", () => {
  // As a 26.12 server stored it.
  const saved = {
    enableRustdesk: true,
    rustdeskId: "422 251 264",
    rustdeskIdServer: "rs.example.com",
    rustdeskRelayServer: "relay.example.com",
    rustdeskKey: "KEY=",
    rustdeskPort: 21118,
    rustdeskDirect: false,
    rustdeskAllowPlain: false,
  };
  const save = async (values: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(values)) {
      await server!.mock.ctx.settings.setHost(7, key, value);
    }
  };
  const rustdeskTarget = () => ({
    "7:rustdesk": target({ username: "", fields: {} }),
  });

  it("opens a host saved in 26.12 without any edit", async () => {
    server = await start({ protocolTargets: rustdeskTarget() });
    await save(saved);
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rustdesk",
      rustdeskCodecs: "vp9",
    });
    expect(response.status).toBe(200);
    const { connection } = openToken(response.body.token)!;
    expect(connection.type).toBe("rustdesk");
    expect(connection.settings).toMatchObject({
      "rustdesk-id": "422 251 264",
      "id-server": "rs.example.com",
      "relay-server": "relay.example.com",
      "server-key": "KEY=",
      password: "secret",
      codecs: "vp9",
      direct: false,
      "allow-plain": false,
    });
  });

  it("uses the password and code typed for this session", async () => {
    server = await start({ protocolTargets: rustdeskTarget() });
    await save(saved);
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rustdesk",
      promptedPassword: "typed",
      promptedCode: "123456",
    });
    expect(openToken(response.body.token)!.connection.settings).toMatchObject({
      password: "typed",
      code: "123456",
    });
  });

  it("dials the host address for direct IP", async () => {
    server = await start({ protocolTargets: rustdeskTarget() });
    await save({ ...saved, rustdeskDirect: true, rustdeskPort: 21119 });
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rustdesk",
    });
    expect(openToken(response.body.token)!.connection.settings).toMatchObject({
      direct: true,
      hostname: "10.0.0.7",
      port: 21119,
    });
  });

  it("mints a quick connect by ID and refuses this server", async () => {
    server = await start();
    const byId = await server.request("POST", "/token", {
      type: "rustdesk",
      hostname: "422251264",
      password: "pw",
      rustdeskIdServer: "10.0.0.9",
      rustdeskCodecs: "vp9",
    });
    expect(byId.status).toBe(200);
    expect(openToken(byId.body.token)!.connection.settings).toMatchObject({
      "rustdesk-id": "422251264",
      "id-server": "10.0.0.9",
      "termix-typed-servers": "true",
      codecs: "vp9",
    });
    for (const body of [
      { hostname: "127.0.0.1" },
      { hostname: "1", rustdeskIdServer: "localhost" },
    ]) {
      const refused = await server.request("POST", "/token", {
        type: "rustdesk",
        ...body,
      });
      expect(refused.status).toBe(400);
    }
  });

  it("ignores a typed servers flag the caller sends", async () => {
    server = await start();
    const response = await server.request("POST", "/token", {
      type: "rustdesk",
      hostname: "1",
      "termix-typed-servers": "false",
      "termix-dial-address": "127.0.0.1",
      rustdeskIdServer: "10.0.0.9",
    });
    const { settings } = openToken(response.body.token)!.connection;
    expect(settings["termix-typed-servers"]).toBe("true");
    expect(settings).not.toHaveProperty("termix-dial-address");
  });
});

describe("required recording and access policy", () => {
  it("answers 403 with the request tab when access is needed", async () => {
    server = await start({ protocolTargets: { "7:rdp": target() } });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    const refusal = Object.assign(new Error("Ask for access first"), {
      code: "access-required",
      toJSON: () => ({
        error: "Ask for access first",
        code: "access-required",
        requestTab: "access",
        pluginId: "privileged-access",
      }),
    });
    server.mock.ctx.credentials.resolveHostProtocol = async () => {
      throw refusal;
    };
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
    });
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({
      code: "access-required",
      requestTab: "access",
    });
  });
});

describe("the rest of the routes", () => {
  it("mints a quick connect token with the caller's defaults", async () => {
    server = await start();
    await server.mock.ctx.settings.setUser("user-1", "colorDepth", "24");
    const response = await server.request("POST", "/token", {
      type: "rdp",
      hostname: "10.0.0.9",
      username: "u",
      password: "p",
    });
    expect(response.status).toBe(200);
    expect(openToken(response.body.token)?.connection.settings).toMatchObject({
      hostname: "10.0.0.9",
      port: 3389,
      "color-depth": 24,
    });
  });

  it("ignores path settings a quick connect tries to set", async () => {
    server = await start();
    const response = await server.request("POST", "/token", {
      type: "rdp",
      hostname: "10.0.0.9",
      "recording-name": "../../evil",
      "drive-path": "/etc",
      "recording-path": "/tmp/x",
      width: 800,
    });
    expect(response.status).toBe(200);
    const token = openToken(response.body.token);
    expect(token?.connection.settings["recording-name"]).toBeUndefined();
    expect(token?.connection.settings["drive-path"]).toBeUndefined();
    expect(token?.connection.settings["recording-path"]).toBeUndefined();
    expect(token?.connection.settings.width).toBe(800);
  });

  it("drops VNC listen mode from a quick connect", async () => {
    server = await start();
    const response = await server.request("POST", "/token", {
      type: "vnc",
      hostname: "10.0.0.9",
      "reverse-connect": true,
      "listen-timeout": 60000,
    });
    expect(response.status).toBe(200);
    const settings = openToken(response.body.token)?.connection.settings;
    expect(settings?.["reverse-connect"]).toBeUndefined();
    expect(settings?.["listen-timeout"]).toBeUndefined();
  });

  it("needs the sessions permission to mint a token", async () => {
    server = await start({ permissions: [] });
    const quick = await server.request("POST", "/token", {
      type: "rdp",
      hostname: "10.0.0.9",
    });
    expect(quick.status).toBe(403);
    const saved = await server.request("POST", "/connect-host/1", {});
    expect(saved.status).toBe(403);
  });

  it("offers native RDP only in the desktop app", async () => {
    server = await start();
    expect((await server.request("GET", "/native-rdp")).body).toEqual({
      available: false,
    });
    expect(
      (await server.request("POST", "/native-rdp", { host: "10.0.0.7" }))
        .status,
    ).toBe(404);
  });

  it("keeps the native RDP client shut when recording is required", async () => {
    recording.require();
    server = await start();
    server.mock.ctx.desktop.local.available = async () => true;
    const open = vi.fn();
    server.mock.ctx.desktop.local.fs.open = open;
    const response = await server.request("POST", "/native-rdp", {
      host: "10.0.0.7",
      hostId: 7,
    });
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: "RECORDING_REQUIRED" });
    expect(recording.asked).toEqual([[7]]);
    expect(open).not.toHaveBeenCalled();
  });

  it("does not hand out another user's session id", async () => {
    server = await start();
    const response = await server.request("GET", "/connection/unknown");
    expect(response.body).toEqual({ guacamoleConnectionId: null });
  });
});

describe("activate", () => {
  it("provides sessions.live for rdp, vnc, ard and telnet", async () => {
    server = await start();
    expect([...server.mock.services.keys()].sort()).toEqual(
      expect.arrayContaining([
        "sessions.live#ard",
        "sessions.live#rdp",
        "sessions.live#telnet",
        "sessions.live#vnc",
      ]),
    );
  });
});

describe("GET /status for a saved host", () => {
  it("refuses a host the caller cannot resolve", async () => {
    server = await start();
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    const result = await server.request("GET", "/status?hostId=7&protocol=rdp");
    expect(result.status).toBe(404);
    expect(result.body.guacd).toBeUndefined();
  });

  it("refuses disabled protocols", async () => {
    server = await start({ protocolTargets: { "7:rdp": target() } });
    const result = await server.request("GET", "/status?hostId=7&protocol=rdp");
    expect(result.status).toBe(400);
  });

  it.each([
    "hostId=bad&protocol=rdp",
    "hostId=0&protocol=rdp",
    "hostId=7&protocol=ssh",
    "hostId=7",
  ])("rejects invalid queries: %s", async (query) => {
    server = await start();
    expect((await server.request("GET", `/status?${query}`)).status).toBe(400);
  });
});

describe("a host that had a guacd of its own", () => {
  // As a 26.12 server stored it.
  const saved = {
    enableRdp: true,
    rdpPort: 3390,
    guacamoleConfig: {
      "guacd-hostname": "guacd.lan",
      "guacd-port": "4823",
      "color-depth": 16,
    },
  };

  it("opens in the built in engine with no edit", async () => {
    server = await start({ protocolTargets: { "7:rdp": target() } });
    const { settings } = server.mock.ctx;
    await settings.set("useGuacd", true);
    await settings.set("guacdUrl", "guacd:4822");
    await settings.set("hostGuacd", {
      "7": { hostname: "guacd.lan", port: 4823 },
    });
    for (const [key, value] of Object.entries(saved)) {
      await settings.setHost(7, key, value);
    }
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
    });
    expect(response.status).toBe(200);
    expect(response.body.guacamoleConnectionId).toBe(
      `$${response.body.termixConnectId}`,
    );
    const { connection } = openToken(response.body.token)!;
    expect(connection.type).toBe("rdp");
    expect(connection.settings).toMatchObject({
      hostname: "10.0.0.7",
      port: 3390,
      "color-depth": 16,
    });
    expect(JSON.stringify(connection)).not.toContain("guacd");
  });
});

/** The app and the phone app update on their own, so 26.12 clients still ask. */
describe("clients from 26.12", () => {
  it("answers the released phone app", async () => {
    server = await start({
      protocolTargets: {
        "7:rdp": target({ authType: "none", username: "", password: "" }),
      },
    });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    // What Termix Mobile 2.1 posts: guacamole-api.ts connectGuacamoleHost.
    const { status, body } = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
      promptedUsername: "alice",
      promptedPassword: "typed",
      promptedDomain: "CORP",
    });
    expect(status).toBe(200);
    expect(body.token).toEqual(expect.any(String));
    // It puts the token in the display address as a query value.
    const url = new URL("ws://termix/plugin-ws/remote-desktop/display");
    url.search = new URLSearchParams({
      token: body.token,
      width: "390",
      height: "700",
      dpi: "96",
    }).toString();
    const sent = new URL(url.href).searchParams.get("token")!;
    expect(openToken(sent)?.connection.settings).toMatchObject({
      username: "alice",
      password: "typed",
      domain: "CORP",
    });
  });

  it("answers what the desktop app checks before it connects", async () => {
    server = await start({ protocolTargets: { "7:rdp": target() } });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    const status = await server.request("GET", "/status?hostId=7&protocol=rdp");
    expect(status.body).toMatchObject({
      enabled: true,
      guacd: {
        host: expect.any(String),
        port: expect.any(Number),
        status: "connected",
      },
    });
    // Its host editor shows the guacd fields read only.
    expect((await server.request("GET", "/guacd-host/7")).body).toEqual({
      hostname: "",
      port: null,
      canEdit: false,
    });
    const quick = await server.request("POST", "/token", {
      type: "vnc",
      hostname: "10.0.0.9",
      password: "x",
    });
    expect(quick.status).toBe(200);
    expect(quick.body.token).toEqual(expect.any(String));
  });

  it("still checks who asks for the old guacd address", async () => {
    server = await start();
    expect((await server.request("GET", "/guacd-host/x")).status).toBe(400);
    vi.spyOn(server.mock.ctx.hosts, "checkAccess").mockResolvedValue({
      hasAccess: false,
      isOwner: false,
    } as never);
    expect((await server.request("GET", "/guacd-host/7")).status).toBe(404);
    await server.close();
    server = await start({ permissions: [] });
    expect((await server.request("GET", "/guacd-host/7")).status).toBe(403);
  });
});

describe("the engine", () => {
  it("reports a connected guacd so older clients still connect", async () => {
    server = await start();
    const status = await server.request("GET", "/status");
    expect(status.body).toMatchObject({
      enabled: true,
      engine: "builtin",
      guacd: { status: "connected" },
    });
  });

  it("returns the session id up front for a saved host", async () => {
    server = await start({ protocolTargets: { "7:rdp": target() } });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
    });
    expect(response.body.guacamoleConnectionId).toBe(
      `$${response.body.termixConnectId}`,
    );
  });

  it("tunnels jump hosts on loopback, where the engine dials", async () => {
    const forward = vi.fn(
      async (_hop: number, target: { bindHost?: string }) => ({
        bindHost: target.bindHost ?? "",
        bindPort: 4444,
        close: async () => {},
      }),
    );
    const jumped = target();
    jumped.host.jumpHosts = [{ hostId: 3 }] as never;
    setRunningTunnelsAccess({ forward } as never);
    onTestFinished(() => setRunningTunnelsAccess(null));
    server = await start({
      protocolTargets: { "7:rdp": jumped },
    });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
    });
    expect(forward.mock.calls[0][1]).toMatchObject({
      targetHost: "10.0.0.7",
      targetPort: 3389,
      bindHost: "127.0.0.1",
    });
    expect(openToken(response.body.token)?.connection.settings).toMatchObject({
      hostname: "127.0.0.1",
      port: 4444,
    });
  });

  it("closes the jump tunnel when the token can't be made, and logs the real address", async () => {
    const close = vi.fn(async () => {});
    const forward = async () => ({
      bindHost: "127.0.0.1",
      bindPort: 4444,
      close,
    });
    const jumped = target();
    jumped.host.jumpHosts = [{ hostId: 3 }] as never;
    setRunningTunnelsAccess({ forward } as never);
    onTestFinished(() => setRunningTunnelsAccess(null));
    server = await start({ protocolTargets: { "7:rdp": jumped } });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    const record = vi.spyOn(server.mock.ctx.audit, "record");
    const connect = () =>
      server!.request("POST", "/connect-host/7", { protocol: "rdp" });

    expect((await connect()).status).toBe(200);
    expect(record.mock.lastCall?.[0]).toMatchObject({
      resourceName: "10.0.0.7:3389",
    });
    expect(close).not.toHaveBeenCalled();

    minted.mockImplementationOnce(() => {
      throw new Error("no token");
    });
    expect((await connect()).status).toBe(500);
    expect(close).toHaveBeenCalledOnce();
  });

  it("says why a jump host did not connect", async () => {
    const jumped = target();
    jumped.host.jumpHosts = [{ hostId: 3 }] as never;
    server = await start({ protocolTargets: { "7:rdp": jumped } });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    const reason = "This host's key is not trusted yet.";
    vi.spyOn(server.mock.ctx.ssh, "jumpChain").mockRejectedValue(
      new Error(reason),
    );
    const { status, body } = await server.request("POST", "/connect-host/7", {
      protocol: "rdp",
    });
    expect(status).toBe(500);
    expect(body.error).toBe(`A jump host did not connect. ${reason}`);
  });

  it("sends H.264 to a browser that can play it, unless the host says no", async () => {
    server = await start({ protocolTargets: { "7:rdp": target() } });
    await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    const setting = async (body: object) => {
      const { body: answer } = await server!.request(
        "POST",
        "/connect-host/7",
        { protocol: "rdp", ...body },
      );
      return openToken(answer.token)?.connection.settings["termix-h264"];
    };
    expect(await setting({ h264: true })).toBe("auto");
    expect(await setting({})).toBeUndefined();
    await server.mock.ctx.settings.setHost(7, "guacamoleConfig", {
      graphics: "compatible",
      "termix-h264": "always",
    });
    expect(await setting({ h264: true })).toBeUndefined();
  });

  describe("the RDP host's certificate", () => {
    const FINGERPRINT = "d".repeat(64);

    const connect = async (body: Record<string, unknown> = {}) => {
      const response = await server!.request("POST", "/connect-host/7", {
        protocol: "rdp",
        ...body,
      });
      expect(response.status).toBe(200);
      return openToken(response.body.token)?.connection.settings ?? {};
    };
    const saved = async () =>
      (await server!.mock.ctx.settings.getAll("host", 7)).rdpCertificates;

    beforeEach(async () => {
      server = await start({ protocolTargets: { "7:rdp": target() } });
      await server.mock.ctx.settings.setHost(7, "enableRdp", true);
    });

    it("keeps what the person trusted, next to what was there", async () => {
      expect(await connect()).not.toHaveProperty(HOST_CAN_ASK);
      const first = await connect({
        canCheckCertificate: true,
        hostCertificates: { "DC-1": FINGERPRINT, "dc-2": "not one" },
      });
      expect(first).toMatchObject({
        [HOST_CAN_ASK]: "true",
        [HOST_CERTIFICATES]: JSON.stringify({ "dc-1": FINGERPRINT }),
      });
      await connect({ hostCertificates: { "dc-2": FINGERPRINT } });
      expect(await saved()).toEqual({
        "dc-1": FINGERPRINT,
        "dc-2": FINGERPRINT,
      });
      expect((await connect())[HOST_CERTIFICATES]).toContain("dc-1");
    });

    it("trusts it for one session when the person can't edit the host", async () => {
      vi.spyOn(server!.mock.ctx.hosts, "checkAccess").mockImplementation(
        async (_id, level) =>
          ({ hasAccess: level !== "edit", isOwner: false }) as never,
      );
      const settings = await connect({
        hostCertificates: { "dc-1": FINGERPRINT },
      });
      expect(settings[HOST_CERTIFICATES]).toContain(FINGERPRINT);
      expect(await saved()).toBeUndefined();
    });

    it("is left out with Ignore certificate on", async () => {
      await server!.mock.ctx.settings.setHost(7, "rdpIgnoreCert", true);
      expect(await connect({ canCheckCertificate: true })).not.toHaveProperty(
        HOST_CAN_ASK,
      );
    });
  });

  describe("RD Gateway", () => {
    const GATEWAY = { "gateway-hostname": "gw.example.com" };
    const FINGERPRINT = "c".repeat(64);

    async function gatewayHost(to = target()) {
      server = await start({ protocolTargets: { "7:rdp": to } });
      await server.mock.ctx.settings.setHost(7, "enableRdp", true);
      await server.mock.ctx.settings.setHost(7, "guacamoleConfig", GATEWAY);
      return server;
    }

    const connect = async (body: Record<string, unknown> = {}) => {
      const response = await server!.request("POST", "/connect-host/7", {
        protocol: "rdp",
        ...body,
      });
      expect(response.status).toBe(200);
      const connection = openToken(response.body.token)?.connection;
      return { response, settings: connection?.settings };
    };

    const saved = async () =>
      (await server!.mock.ctx.settings.getAll("host", 7)).rdpGatewayCertificate;

    it("goes to the gateway from the engine", async () => {
      await gatewayHost();
      const { response, settings } = await connect();
      expect(response.body.guacamoleConnectionId).toBe(
        `$${response.body.termixConnectId}`,
      );
      expect(settings).toMatchObject({
        hostname: "10.0.0.7",
        "gateway-hostname": "gw.example.com",
        "gateway-port": 443,
      });
      expect(settings).not.toHaveProperty(GATEWAY_CERTIFICATE);
    });

    it("keeps a trusted certificate for this gateway only", async () => {
      await gatewayHost();
      const first = await connect({ gatewayCertificate: FINGERPRINT });
      expect(first.settings).toMatchObject({
        [GATEWAY_CERTIFICATE]: FINGERPRINT,
      });
      expect(await saved()).toEqual({
        gateway: "gw.example.com:443",
        fingerprint: FINGERPRINT,
      });
      expect((await connect()).settings).toMatchObject({
        [GATEWAY_CERTIFICATE]: FINGERPRINT,
      });

      await server!.mock.ctx.settings.setHost(7, "guacamoleConfig", {
        "gateway-hostname": "other.example.com",
      });
      expect((await connect()).settings).not.toHaveProperty(
        GATEWAY_CERTIFICATE,
      );
    });

    it("trusts it for one session when the person can't edit the host", async () => {
      await gatewayHost();
      vi.spyOn(server!.mock.ctx.hosts, "checkAccess").mockImplementation(
        async (_id, level) =>
          ({ hasAccess: level !== "edit", isOwner: false }) as never,
      );
      const { settings } = await connect({ gatewayCertificate: FINGERPRINT });
      expect(settings).toMatchObject({ [GATEWAY_CERTIFICATE]: FINGERPRINT });
      expect(await saved()).toBeUndefined();
    });

    it("leads jump hosts to the gateway, not to the host", async () => {
      const forward = vi.fn(
        async (_hop: number, to: { bindHost?: string }) => ({
          bindHost: to.bindHost ?? "",
          bindPort: 4444,
          close: async () => {},
        }),
      );
      setRunningTunnelsAccess({ forward } as never);
      onTestFinished(() => setRunningTunnelsAccess(null));
      const jumped = target();
      jumped.host.jumpHosts = [{ hostId: 3 }] as never;
      await gatewayHost(jumped);
      const { settings } = await connect();
      expect(forward.mock.calls[0][1]).toMatchObject({
        targetHost: "gw.example.com",
        targetPort: 443,
      });
      expect(settings).toMatchObject({
        hostname: "10.0.0.7",
        "gateway-hostname": "gw.example.com",
        [GATEWAY_DIAL_HOST]: "127.0.0.1",
        [GATEWAY_DIAL_PORT]: 4444,
      });
    });
  });

  it("remembers the certificate of a VNC server apart from the RDP ones", async () => {
    const FINGERPRINT = "e".repeat(64);
    server = await start({ protocolTargets: { "7:vnc": target() } });
    const { settings } = server.mock.ctx;
    await settings.setHost(7, "enableVnc", true);
    await settings.setHost(7, "rdpCertificates", { "10.0.0.7": FINGERPRINT });
    const connect = async (body: object = {}) => {
      const { body: answer } = await server!.request(
        "POST",
        "/connect-host/7",
        { protocol: "vnc", ...body },
      );
      return openToken(answer.token)?.connection.settings;
    };
    expect(await connect({ canCheckCertificate: true })).toMatchObject({
      [HOST_CAN_ASK]: "true",
      [HOST_CERTIFICATES]: "{}",
    });
    await connect({ hostCertificates: { "10.0.0.7": FINGERPRINT } });
    expect((await settings.getAll("host", 7)).vncCertificates).toEqual({
      "10.0.0.7": FINGERPRINT,
    });
    expect((await connect())?.[HOST_CERTIFICATES]).toContain(FINGERPRINT);
  });

  it("dials a VNC host itself", async () => {
    server = await start({
      protocolTargets: { "7:vnc": target({ username: "" }) },
    });
    await server.mock.ctx.settings.setHost(7, "enableVnc", true);
    const response = await server.request("POST", "/connect-host/7", {
      protocol: "vnc",
    });
    expect(openToken(response.body.token)?.connection.settings).toMatchObject({
      hostname: "10.0.0.7",
      port: 5900,
    });
  });
});
