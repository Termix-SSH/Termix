/**
 * API keys and the server held to some addresses, over HTTP and sockets. The
 * app trusts X-Forwarded-For from loopback only, as in database.ts, so a test
 * picks its address with the header the bundled nginx writes. What nginx adds
 * goes last, and anything before it is what a client made up.
 */
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { TestSqliteDatabase } from "../database/repositories/test-support.js";
import type { DatabaseContext } from "../../database/repositories/database-context.js";

const h = vi.hoisted(() => ({
  context: null as DatabaseContext | null,
  audits: [] as Array<Record<string, unknown>>,
}));

vi.mock("../../logging/logger.js", () => {
  const log = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  };
  return {
    authLogger: log,
    databaseLogger: log,
    pluginLogger: log,
    systemLogger: log,
  };
});
vi.mock("../../database/repositories/factory.js", async () => {
  const { ApiKeyRepository } =
    await import("../../database/repositories/api-key-repository.js");
  const { UserRepository } =
    await import("../../database/repositories/user-repository.js");
  const { SettingsRepository } =
    await import("../../database/repositories/settings-repository.js");
  return {
    createCurrentApiKeyRepository: () => new ApiKeyRepository(h.context!),
    createCurrentUserRepository: () => new UserRepository(h.context!),
    createCurrentSettingsRepository: () => new SettingsRepository(h.context!),
  };
});
vi.mock("../../audit/audit-logger.js", () => ({
  logAudit: async (entry: Record<string, unknown>) => {
    h.audits.push(entry);
  },
  getAuditUsername: async (id: string) => id,
  getRequestMeta: () => ({ ipAddress: "x", userAgent: "test" }),
}));
// Socket tokens are "<userId>" or "<userId>:<apiKeyId>" here.
vi.mock("../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      verifyJWTToken: async (token: string) => {
        const [userId, apiKeyId] = token.split(".");
        return { userId, sessionId: `s-${userId}`, apiKeyId };
      },
    }),
  },
}));

const { handleApiKeyAuth } = await import("../../auth/api-key-auth.js");
const allowed = await import("../../http/allowed-addresses.js");
const { resetRateLimits } = await import("../../http/rate-limit.js");
const { registerUserApiKeyRoutes } =
  await import("../../users/routes/user-api-key-routes.js");
const { registerAllowedAddressRoutes } =
  await import("../../users/routes/allowed-address-routes.js");
const ws = await import("../../plugins/ws.js");
const sockets = await import("../../auth/socket-sessions.js");

const HOME = "203.0.113.7";
const AWAY = "198.51.100.9";

let server: http.Server;
let adapter: TestSqliteDatabase;
let base: string;

beforeAll(async () => {
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(allowed.allowedAddressesGuard);
  app.use(express.json());
  app.get("/health", (_req, res) => void res.json({ status: "ok" }));
  app.get(
    "/.well-known/acme-challenge/:token",
    (_req, res) => void res.send("challenge"),
  );
  const signedIn: express.RequestHandler = async (req, res, next) => {
    const token = req.headers.authorization?.slice(7) ?? "";
    if (token.startsWith("tmx_")) {
      return handleApiKeyAuth(req as never, res, next, token);
    }
    if (await allowed.refuseAdminAddress(req, res, token)) return;
    Object.assign(req, { userId: token });
    next();
  };
  const users = express.Router();
  registerUserApiKeyRoutes(users, signedIn, signedIn);
  registerAllowedAddressRoutes(users, signedIn);
  app.use("/users", users);
  app.get("/plugin-api/sharing/public", (_req, res) => void res.json({}));
  server = http.createServer(app);
  ws.attachPluginWebSockets(server);
  ws.registerPluginWsRoute(
    "sample",
    "/live",
    () => {},
    ["network:serve"],
    {},
    "builtin",
  );
  ws.registerPluginWsRoute(
    "sample",
    "/shared",
    () => {},
    ["network:serve"],
    { public: true },
    "builtin",
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise((done) => server.close(done)));

beforeEach(async () => {
  adapter = new TestSqliteDatabase();
  h.context = await adapter.connect();
  await adapter.exec(`
    INSERT INTO users (id, username, password_hash, is_admin)
    VALUES ('admin', 'admin', 'h', 1), ('bob', 'bob', 'h', 0);
  `);
  h.audits = [];
  resetRateLimits();
  sockets.resetSocketSessions();
  allowed.setAllowedAddressesForTests();
});

afterEach(async () => {
  delete process.env.ALLOWED_ADDRESSES_OFF;
  delete process.env.ELECTRON_EMBEDDED;
  await adapter.close();
});

async function call(
  path: string,
  {
    from = HOME,
    as = "admin",
    method = "GET",
    body,
  }: {
    from?: string;
    as?: string;
    method?: string;
    body?: unknown;
  } = {},
) {
  const res = await fetch(`http://${base}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${as}`,
      "x-forwarded-for": from,
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text.startsWith("{") ? JSON.parse(text) : text,
  };
}

function open(path: string, token: string | null, from: string) {
  return new Promise<{ outcome: string | number; socket?: WebSocket }>(
    (resolve) => {
      const socket = new WebSocket(
        `ws://${base}/plugin-ws/sample${path}`,
        token ? [`termix.jwt.${token}`] : [],
        { headers: { "x-forwarded-for": from } },
      );
      socket.once("open", () => resolve({ outcome: "open", socket }));
      socket.once("unexpected-response", (_req, res) =>
        resolve({ outcome: res.statusCode ?? 0 }),
      );
      socket.once("error", () => resolve({ outcome: 0 }));
    },
  );
}

async function newKey(allowedAddresses?: unknown) {
  const made = await call("/users/api-keys", {
    method: "POST",
    body: { name: "ci", userId: "admin", scopes: ["full"], allowedAddresses },
  });
  return made;
}

const setList = (body: unknown, from = HOME) =>
  call("/users/allowed-addresses", { method: "PUT", body, from });

describe("an API key limited to addresses", () => {
  it("works from its addresses and nowhere else", async () => {
    const made = await newKey([HOME, "2001:db8::/32"]);
    expect(made.body.allowedAddresses).toEqual([HOME, "2001:db8::/32"]);
    const as = made.body.token;
    const get = (from: string) => call("/users/api-keys/mine", { as, from });

    expect((await get(HOME)).status).toBe(200);
    expect((await get(`::ffff:${HOME}`)).status).toBe(200);
    expect((await get("2001:db8::1")).status).toBe(200);
    const refused = await get(AWAY);
    expect(refused).toEqual({
      status: 401,
      body: { error: "Invalid API key" },
    });
    expect((await get(`::ffff:${AWAY}`)).status).toBe(401);
  });

  it("can't be fooled by a made up X-Forwarded-For", async () => {
    const as = (await newKey([HOME])).body.token;
    for (const from of [`${HOME}, ${AWAY}`, `127.0.0.1, ${HOME}, ${AWAY}`]) {
      expect((await call("/users/api-keys/mine", { as, from })).status).toBe(
        401,
      );
    }
  });

  it("writes one audit line per address, not one per request", async () => {
    const made = await newKey([HOME]);
    h.audits = [];
    for (let i = 0; i < 5; i++) {
      await call("/users/api-keys/mine", { as: made.body.token, from: AWAY });
    }
    await vi.waitFor(() => expect(h.audits).toHaveLength(1));
    expect(h.audits[0]).toMatchObject({
      action: "api_key_address_refused",
      resourceId: made.body.id,
      ipAddress: AWAY,
      success: false,
    });
    for (let i = 0; i < 60; i++) {
      await call("/users/api-keys/mine", {
        as: made.body.token,
        from: `198.51.100.${i}`,
      });
    }
    expect(h.audits.length).toBeLessThanOrEqual(20);
  });

  it("holds for its sockets too", async () => {
    const { id } = (await newKey([HOME])).body;
    const good = await open("/live", `admin.${id}`, HOME);
    expect(good.outcome).toBe("open");
    good.socket?.terminate();
    expect((await open("/live", `admin.${id}`, AWAY)).outcome).toBe(401);
    expect(
      (await open("/live", `admin.${id}`, `${HOME}, ${AWAY}`)).outcome,
    ).toBe(401);
    expect((await open("/live", "admin.gone", HOME)).outcome).toBe(401);
  });

  it("refuses a list with something else on it, and works without one", async () => {
    const bad = await newKey(["example.com"]);
    expect(bad).toMatchObject({
      status: 400,
      body: { code: "INVALID_ADDRESS" },
    });
    const as = (await newKey([])).body.token;
    expect(
      (await call("/users/api-keys/mine", { as, from: AWAY })).status,
    ).toBe(200);
  });
});

describe("allowed addresses for the server", () => {
  it("won't lock its author out unless they force it", async () => {
    const list = { scope: "all", addresses: [AWAY] };
    const refused = await setList(list);
    expect(refused).toMatchObject({
      status: 409,
      body: { code: "ADDRESS_LOCKOUT", yourAddress: HOME },
    });
    expect((await call("/users/allowed-addresses")).body).toMatchObject({
      addresses: [],
      yourAddress: HOME,
    });
    // A made up address does not count as theirs.
    expect((await setList(list, `${AWAY}, ${HOME}`)).status).toBe(409);
    expect((await setList({ ...list, scope: "admins" })).status).toBe(409);

    expect((await setList({ ...list, force: true })).status).toBe(200);
    expect((await call("/users/allowed-addresses")).status).toBe(403);
    expect(h.audits.map((entry) => entry.action)).toContain(
      "update_allowed_addresses",
    );
  });

  it("lets its author back in with the env variable", async () => {
    await setList({ scope: "all", addresses: [AWAY], force: true });
    expect((await call("/users/allowed-addresses")).status).toBe(403);
    process.env.ALLOWED_ADDRESSES_OFF = "true";
    expect((await call("/users/allowed-addresses")).body).toMatchObject({
      turnedOff: true,
      addresses: [AWAY],
    });
    const socket = await open("/live", "admin", HOME);
    expect(socket.outcome).toBe("open");
    socket.socket?.terminate();
  });

  it("covers routes, plugin routes, share links and sockets, not health or ACME", async () => {
    await setList({ scope: "all", addresses: [HOME] });
    for (const path of [
      "/users/api-keys/mine",
      "/plugin-api/sharing/public",
      "/health/../users/api-keys/mine",
      "/missing",
    ]) {
      expect(await call(path, { from: AWAY })).toMatchObject({
        status: 403,
        body: { code: "ADDRESS_NOT_ALLOWED" },
      });
    }
    expect((await call("/health", { from: AWAY })).status).toBe(200);
    expect(
      (await call("/.well-known/acme-challenge/abc", { from: AWAY })).status,
    ).toBe(200);
    expect((await open("/live", "bob", AWAY)).outcome).toBe(403);
    expect((await open("/shared", null, AWAY)).outcome).toBe(403);
    expect(
      (await call("/plugin-api/sharing/public", { from: HOME })).status,
    ).toBe(200);
  });

  it("can hold only admin accounts, with sessions, keys and sockets", async () => {
    const key = (await newKey()).body.token;
    await setList({ scope: "admins", addresses: [HOME] });
    const mine = (as: string, from: string) =>
      call("/users/api-keys/mine", { as, from }).then((res) => res.status);
    expect(await mine("bob", AWAY)).toBe(200);
    expect(await mine("admin", AWAY)).toBe(403);
    expect(await mine(key, AWAY)).toBe(403);
    expect(await mine(key, HOME)).toBe(200);
    expect((await open("/live", "admin", AWAY)).outcome).toBe(401);
    const bob = await open("/live", "bob", AWAY);
    expect(bob.outcome).toBe("open");
    bob.socket?.terminate();
  });

  it("closes the sockets the new list refuses", async () => {
    const away = await open("/live", "admin", AWAY);
    const home = await open("/live", "bob", HOME);
    const closed = new Promise((done) => away.socket!.once("close", done));
    await setList({ scope: "all", addresses: [HOME] });
    await closed;
    expect(home.socket!.readyState).toBe(WebSocket.OPEN);
    home.socket!.terminate();
  });

  it("is off in the desktop app, and read again at start", async () => {
    await setList({ scope: "all", addresses: [AWAY], force: true });
    allowed.setAllowedAddressesForTests();
    await allowed.loadAllowedAddresses();
    expect(allowed.getAllowedAddresses().addresses).toEqual([AWAY]);
    expect(allowed.isAddressAllowed(HOME)).toBe(false);
    process.env.ELECTRON_EMBEDDED = "true";
    expect(allowed.isAddressAllowed(HOME)).toBe(true);
  });

  it("does not start open when the saved list is damaged", async () => {
    await adapter.exec(
      `INSERT INTO settings (key, value) VALUES ('allowed_addresses', '{"addresses":["x"]}')`,
    );
    await expect(allowed.loadAllowedAddresses()).rejects.toThrow(
      "ALLOWED_ADDRESSES_OFF",
    );
    process.env.ALLOWED_ADDRESSES_OFF = "true";
    await allowed.loadAllowedAddresses();
    expect(allowed.getAllowedAddresses().addresses).toEqual([]);
  });

  it("refuses a bad scope or address", async () => {
    expect((await setList({ scope: "x", addresses: [] })).status).toBe(400);
    expect((await setList({ scope: "all", addresses: ["x"] })).status).toBe(
      400,
    );
  });
});
