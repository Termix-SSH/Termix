import crypto from "crypto";
import { jwt } from "../fixtures/legacy-jwt.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const jwtSecret = "a".repeat(64);
const encryptionKey = crypto.randomBytes(32);

const mocks = vi.hoisted(() => ({
  hasUserDEK: vi.fn(() => false),
  adoptRecoveredDEK: vi.fn(async () => {}),
  revoke: vi.fn(async () => true),
  touch: vi.fn(async (..._args: unknown[]) => true),
  created: [] as Array<Record<string, unknown>>,
}));

vi.mock("../../database/db/index.js", () => ({
  db: {},
  getDb: () => ({}),
  saveMemoryDatabaseToFile: vi.fn(),
}));

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentSettingsRepository: () => ({ get: async () => null }),
  createCurrentSessionRepository: () => ({
    findById: async (id: string) => {
      const minutesAgo = (n: number) =>
        new Date(Date.now() - n * 60_000).toISOString();
      if (id === "expired") {
        return { id, expiresAt: new Date(Date.now() - 1000).toISOString() };
      }
      if (id === "idle") {
        return { id, idleTimeout: 600, lastActiveAt: minutesAgo(11) };
      }
      if (id === "active") {
        return { id, idleTimeout: 600, lastActiveAt: minutesAgo(5) };
      }
      if (id === "setup") return { id, restriction: "second-factor-setup" };
      return { id };
    },
    create: async (row: Record<string, unknown>) => {
      mocks.created.push(row);
      return row;
    },
    revoke: mocks.revoke,
    touch: mocks.touch,
  }),
  createCurrentUserRepository: () => ({ findById: async () => null }),
  createCurrentApiKeyRepository: () => ({}),
  createCurrentTrustedDeviceRepository: () => ({}),
  getCurrentSettingValue: () => null,
}));

vi.mock("../../crypto/user-keys.js", () => ({
  UserKeyManager: {
    getInstance: () => ({
      hasUserDEK: mocks.hasUserDEK,
      tryGetUserDEK: vi.fn(() => null),
      invalidate: vi.fn(),
    }),
  },
}));

vi.mock("../../crypto/migration/dek-migration.js", () => ({
  adoptRecoveredDEK: mocks.adoptRecoveredDEK,
  migratePasswordUserAtLogin: vi.fn(async () => true),
}));

vi.mock("../../crypto/system-crypto.js", () => ({
  SystemCrypto: {
    getInstance: () => ({
      getJWTSecret: async () => jwtSecret,
      getEncryptionKey: async () => encryptionKey,
    }),
  },
}));

const { AuthManager } = await import("../../auth/auth-manager.js");
const { allowsSetupSession } = await import("../../auth/session-access.js");
const { registerSecondFactor } = await import("../../auth/registry.js");
const { downloadTarget, issueDownloadTicket } =
  await import("../../plugins/download-tickets.js");
const authManager = AuthManager.getInstance();

function makeLegacyDataKeyWrap(
  userId: string,
  dek: Buffer,
): Record<string, string> {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
  cipher.setAAD(Buffer.from(`${userId}:s1`, "utf8"));
  const data = Buffer.concat([cipher.update(dek), cipher.final()]);
  return {
    version: "v1",
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    data: data.toString("base64url"),
  };
}

beforeEach(() => {
  mocks.created.length = 0;
  mocks.revoke.mockClear();
  mocks.touch.mockClear();
  mocks.hasUserDEK.mockReset().mockReturnValue(false);
  mocks.adoptRecoveredDEK.mockReset().mockResolvedValue(undefined);
});

describe("AuthManager token handling", () => {
  it("issues tokens without a dataKeyWrap", async () => {
    const token = await authManager.generateJWTToken("user-1");
    const payload = jwt.decode(token) as Record<string, unknown>;

    expect(payload.userId).toBe("user-1");
    expect(payload.dataKeyWrap).toBeUndefined();
  });

  it("adopts the DEK from a legacy dataKeyWrap token on verify", async () => {
    const dek = crypto.randomBytes(32);
    const token = jwt.sign(
      {
        userId: "user-1",
        sessionId: "s1",
        dataKeyWrap: makeLegacyDataKeyWrap("user-1", dek),
      },
      jwtSecret,
      { expiresIn: "1h" },
    );

    const payload = await authManager.verifyJWTToken(token);

    expect(payload?.userId).toBe("user-1");
    expect(mocks.adoptRecoveredDEK).toHaveBeenCalledOnce();
    const [userId, adopted] = mocks.adoptRecoveredDEK.mock.calls[0] as [
      string,
      Buffer,
    ];
    expect(userId).toBe("user-1");
    expect(adopted.equals(dek)).toBe(true);
  });

  it("skips adoption when the user already has a v3 key", async () => {
    mocks.hasUserDEK.mockReturnValue(true);
    const token = jwt.sign(
      {
        userId: "user-1",
        sessionId: "s1",
        dataKeyWrap: makeLegacyDataKeyWrap("user-1", crypto.randomBytes(32)),
      },
      jwtSecret,
      { expiresIn: "1h" },
    );

    await authManager.verifyJWTToken(token);

    expect(mocks.adoptRecoveredDEK).not.toHaveBeenCalled();
  });

  it("tolerates a tampered dataKeyWrap without failing verification", async () => {
    const wrap = makeLegacyDataKeyWrap("user-1", crypto.randomBytes(32));
    wrap.tag = Buffer.from(
      Buffer.from(wrap.tag, "base64url").map((b) => b ^ 0xff),
    ).toString("base64url");
    const token = jwt.sign(
      { userId: "user-1", sessionId: "s1", dataKeyWrap: wrap },
      jwtSecret,
      {
        expiresIn: "1h",
      },
    );

    const payload = await authManager.verifyJWTToken(token);

    expect(payload?.userId).toBe("user-1");
    expect(mocks.adoptRecoveredDEK).not.toHaveBeenCalled();
  });

  it("rejects a signed token with no session behind it", async () => {
    const token = jwt.sign({ userId: "user-1" }, jwtSecret, {
      expiresIn: "1h",
    });
    expect(await authManager.verifyJWTToken(token)).toBeNull();
  });

  it("rejects a token whose session has expired", async () => {
    const token = jwt.sign(
      { userId: "user-1", sessionId: "expired" },
      jwtSecret,
      { expiresIn: "1h" },
    );
    expect(await authManager.verifyJWTToken(token)).toBeNull();
  });

  it("issues distinct pending tokens for two logins in the same second", async () => {
    vi.useFakeTimers();
    try {
      const options = { pendingTOTP: true, expiresIn: "10m" };
      const first = await authManager.generateJWTToken("user-1", options);
      const second = await authManager.generateJWTToken("user-1", options);
      expect(first).not.toBe(second);
      expect((await authManager.verifyJWTToken(second))?.pendingTOTP).toBe(
        true,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("still accepts the sessionless pending second-factor token", async () => {
    const token = jwt.sign({ userId: "user-1", pendingTOTP: true }, jwtSecret, {
      expiresIn: "10m",
    });
    const payload = await authManager.verifyJWTToken(token);
    expect(payload?.pendingTOTP).toBe(true);
  });

  it("issues a one minute socket ticket bound to the session", async () => {
    const ticket = await authManager.issueSocketTicket("user-1", "s1");
    const payload = jwt.decode(ticket) as Record<string, number | string>;

    expect(payload.userId).toBe("user-1");
    expect(payload.sessionId).toBe("s1");
    expect(payload.purpose).toBe("ws");
    expect(Number(payload.exp) - Number(payload.iat)).toBe(60);
  });

  it("only accepts a socket ticket where a socket asks for it", async () => {
    const ticket = await authManager.issueSocketTicket("user-1", "s1");

    expect(await authManager.verifyJWTToken(ticket)).toBeNull();
    const payload = await authManager.verifyJWTToken(ticket, {
      allowSocketTicket: true,
    });
    expect(payload?.userId).toBe("user-1");
  });

  it("gives an API key a ticket on a short session that only a socket takes", async () => {
    mocks.created.length = 0;
    const ticket = await authManager.issueApiKeySocketTicket(
      "user-1",
      "key-12345678",
    );
    const payload = jwt.decode(ticket) as Record<string, number | string>;

    expect(payload.userId).toBe("user-1");
    expect(payload.purpose).toBe("ws");
    expect(Number(payload.exp) - Number(payload.iat)).toBe(60);

    const [session] = mocks.created;
    expect(session.userId).toBe("user-1");
    expect(session.id).toBe(payload.sessionId);
    expect(session.deviceInfo).toBe("api-key: socket key-1234");
    const lifetime =
      new Date(String(session.expiresAt)).getTime() -
      new Date(String(session.createdAt)).getTime();
    expect(lifetime).toBe(120_000);

    expect(await authManager.verifyJWTToken(ticket)).toBeNull();
  });

  it("rejects a socket ticket whose session has expired", async () => {
    const ticket = await authManager.issueSocketTicket("user-1", "expired");
    expect(
      await authManager.verifyJWTToken(ticket, { allowSocketTicket: true }),
    ).toBeNull();
  });

  it("rejects a token with an unknown purpose", async () => {
    const token = jwt.sign(
      { userId: "user-1", sessionId: "s1", purpose: "other" },
      jwtSecret,
      { expiresIn: "1h" },
    );
    expect(
      await authManager.verifyJWTToken(token, { allowSocketTicket: true }),
    ).toBeNull();
  });
});

describe("plugin frame tokens", () => {
  const middlewareCall = async (
    middleware: ReturnType<typeof authManager.createAuthMiddleware>,
    token: string,
    headers: Record<string, string> = {},
  ) => {
    const res = {
      statusCode: 200,
      status(code: number) {
        res.statusCode = code;
        return res;
      },
      json() {
        return res;
      },
      clearCookie() {
        return res;
      },
    };
    const next = vi.fn();
    const req = {
      cookies: {},
      headers: { authorization: `Bearer ${token}`, ...headers },
      method: "GET",
      originalUrl: "/plugin-api/docker/x",
      url: "/plugin-api/docker/x",
    } as Record<string, unknown>;
    await middleware(req as never, res as never, next);
    return { res, next, req };
  };

  it("issues a five minute token bound to one plugin and the session", async () => {
    const { token, expiresIn } = await authManager.issuePluginFrameToken(
      "user-1",
      "s1",
      "docker",
    );
    const payload = jwt.decode(token) as Record<string, number | string>;
    expect(payload).toMatchObject({
      userId: "user-1",
      sessionId: "s1",
      purpose: "plugin-frame",
      pluginId: "docker",
    });
    expect(Number(payload.exp) - Number(payload.iat)).toBe(300);
    expect(expiresIn).toBe(300);
  });

  it("is refused by core routes, sockets in general and other plugins", async () => {
    const { token } = await authManager.issuePluginFrameToken(
      "user-1",
      "s1",
      "docker",
    );
    expect(await authManager.verifyJWTToken(token)).toBeNull();
    expect(
      await authManager.verifyJWTToken(token, { allowSocketTicket: true }),
    ).toBeNull();
    expect(
      await authManager.verifyJWTToken(token, { framePluginId: "snippets" }),
    ).toBeNull();
    expect(
      await authManager.verifyJWTToken(token, { framePluginId: "docker" }),
    ).toMatchObject({ userId: "user-1", pluginId: "docker" });

    const core = await middlewareCall(
      authManager.createAuthMiddleware(),
      token,
    );
    expect(core.res.statusCode).toBe(401);
    expect(core.next).not.toHaveBeenCalled();

    const other = await middlewareCall(
      authManager.createAuthMiddleware({ framePluginId: "snippets" }),
      token,
    );
    expect(other.res.statusCode).toBe(401);

    const own = await middlewareCall(
      authManager.createAuthMiddleware({ framePluginId: "docker" }),
      token,
    );
    expect(own.next).toHaveBeenCalled();
    expect(own.req.userId).toBe("user-1");
    expect(own.req.frameToken).toBe(true);
  });

  it("dies with its session", async () => {
    const { token } = await authManager.issuePluginFrameToken(
      "user-1",
      "expired",
      "docker",
    );
    expect(
      await authManager.verifyJWTToken(token, { framePluginId: "docker" }),
    ).toBeNull();
  });

  it("refuses a frame token signed without a session", async () => {
    const token = jwt.sign(
      { userId: "user-1", purpose: "plugin-frame", pluginId: "docker" },
      jwtSecret,
      { expiresIn: 300 },
    );
    expect(
      await authManager.verifyJWTToken(token, { framePluginId: "docker" }),
    ).toBeNull();
  });

  it("never lets a frame act as another user", async () => {
    const { token } = await authManager.issuePluginFrameToken(
      "user-1",
      "s1",
      "docker",
    );
    const call = await middlewareCall(
      authManager.createAuthMiddleware({ framePluginId: "docker" }),
      token,
      { "x-admin-target-user": "user-2" },
    );
    expect(call.res.statusCode).toBe(403);
    expect(call.next).not.toHaveBeenCalled();
  });

  it("accepts a plugin frame token via _frameToken query on GET/HEAD and strips it", async () => {
    const { token } = await authManager.issuePluginFrameToken(
      "user-1",
      "s1",
      "remote-desktop",
    );
    const mw = authManager.createAuthMiddleware({
      framePluginId: "remote-desktop",
    });

    const headers: Record<string, unknown> = {};
    const req = {
      method: "GET",
      url: `/moonlight/web/stream.html?hostId=1&_frameToken=${encodeURIComponent(token)}&appId=2`,
      originalUrl: `/plugin-api/remote-desktop/moonlight/web/stream.html?hostId=1&_frameToken=${encodeURIComponent(token)}&appId=2`,
      query: { hostId: "1", _frameToken: token, appId: "2" },
      headers: {},
      cookies: {},
    } as unknown as Request & { userId?: string; frameToken?: boolean };
    const res = {
      statusCode: 200,
      setHeader: (name: string, value: unknown) => {
        headers[name.toLowerCase()] = value;
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json() {
        return this;
      },
      clearCookie() {
        return this;
      },
    } as unknown as Response;
    const next = vi.fn();

    await mw(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(req.userId).toBe("user-1");
    expect(req.frameToken).toBe(true);
    expect(req.url).toBe("/moonlight/web/stream.html?hostId=1&appId=2");
    expect(req.originalUrl).toBe(
      "/plugin-api/remote-desktop/moonlight/web/stream.html?hostId=1&appId=2",
    );
    expect(req.query).toEqual({ hostId: "1", appId: "2" });
    expect(headers["referrer-policy"]).toBe("no-referrer");

    // POST must not accept _frameToken in the query string.
    const postNext = vi.fn();
    let postStatus = 200;
    await mw(
      {
        method: "POST",
        url: `/moonlight/launch?_frameToken=${encodeURIComponent(token)}`,
        query: { _frameToken: token },
        headers: {},
        cookies: {},
      } as unknown as Request,
      {
        setHeader: () => {},
        status(code: number) {
          postStatus = code;
          return this;
        },
        json() {
          return this;
        },
        clearCookie() {
          return this;
        },
      } as unknown as Response,
      postNext,
    );
    expect(postStatus).toBe(401);
    expect(postNext).not.toHaveBeenCalled();

    // A full login JWT or API key must never be accepted via _frameToken.
    const loginJwt = jwt.sign(
      { userId: "user-1", sessionId: "s1" },
      jwtSecret,
      {
        expiresIn: "1h",
      },
    );
    for (const bad of [loginJwt, "tmx_fake_api_key_value"]) {
      const badNext = vi.fn();
      let badStatus = 200;
      await mw(
        {
          method: "GET",
          url: `/moonlight/web/stream.html?_frameToken=${encodeURIComponent(bad)}`,
          query: { _frameToken: bad },
          headers: {},
          cookies: {},
        } as unknown as Request,
        {
          setHeader: () => {},
          status(code: number) {
            badStatus = code;
            return this;
          },
          json() {
            return this;
          },
          clearCookie() {
            return this;
          },
        } as unknown as Response,
        badNext,
      );
      expect(badStatus).toBe(401);
      expect(badNext).not.toHaveBeenCalled();
    }
  });

  it("refuses a _frameToken of one plugin on another plugin's routes", async () => {
    const { token } = await authManager.issuePluginFrameToken(
      "user-1",
      "s1",
      "remote-desktop",
    );
    const mw = authManager.createAuthMiddleware({ framePluginId: "docker" });
    const next = vi.fn();
    let status = 200;
    await mw(
      {
        method: "GET",
        url: `/page?_frameToken=${encodeURIComponent(token)}`,
        query: { _frameToken: token },
        headers: {},
        cookies: {},
      } as unknown as Request,
      {
        setHeader: () => {},
        status(code: number) {
          status = code;
          return this;
        },
        json() {
          return this;
        },
        clearCookie() {
          return this;
        },
      } as unknown as Response,
      next,
    );
    expect(status).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });
});

describe("plugin download tickets", () => {
  const call = async (
    pluginId: string,
    url: string,
    method = "GET",
  ): Promise<{
    status: number;
    next: ReturnType<typeof vi.fn>;
    req: Record<string, unknown>;
    headers: Record<string, unknown>;
  }> => {
    const mw = authManager.createAuthMiddleware({ framePluginId: pluginId });
    const headers: Record<string, unknown> = {};
    let status = 200;
    const query = Object.fromEntries(new URL(url, "http://x").searchParams);
    const req = {
      method,
      url,
      originalUrl: `/plugin-api/${pluginId}${url}`,
      query,
      headers: {},
      cookies: {},
    } as Record<string, unknown>;
    const res = {
      setHeader: (name: string, value: unknown) => {
        headers[name.toLowerCase()] = value;
      },
      status(code: number) {
        status = code;
        return this;
      },
      json() {
        return this;
      },
      clearCookie() {
        return this;
      },
    };
    const next = vi.fn();
    await mw(req as never, res as never, next);
    return { status, next, req, headers };
  };

  const ticketFor = async (pluginId: string, path: string) => {
    const { token } = await authManager.issuePluginFrameToken(
      "user-1",
      "s1",
      pluginId,
    );
    return issueDownloadTicket({
      pluginId,
      sessionId: "s1",
      target: downloadTarget(path)!,
      token,
    })!;
  };

  it("lets a ticket through once, as the user, as a file", async () => {
    const ticket = await ticketFor(
      "file-manager",
      "/download?path=%2Fetc%2Fhosts",
    );
    const url = `/download?path=%2Fetc%2Fhosts&_download=${ticket}`;
    const first = await call("file-manager", url);
    expect(first.next).toHaveBeenCalledOnce();
    expect(first.req.userId).toBe("user-1");
    expect(first.req.url).toBe("/download?path=%2Fetc%2Fhosts");
    expect(first.req.query).toEqual({ path: "/etc/hosts" });
    expect(first.headers["content-disposition"]).toBe("attachment");
    expect(first.headers["content-security-policy"]).toContain("sandbox");
    expect(first.headers["cache-control"]).toBe("no-store");

    const again = await call("file-manager", url);
    expect(again.status).toBe(401);
    expect(again.next).not.toHaveBeenCalled();
  });

  it("refuses a ticket on another path, plugin or method", async () => {
    for (const [plugin, url, method] of [
      ["file-manager", "/download?path=%2Fetc%2Fshadow", "GET"],
      ["docker", "/download?path=%2Fetc%2Fhosts", "GET"],
      ["file-manager", "/download?path=%2Fetc%2Fhosts", "POST"],
    ] as const) {
      const ticket = await ticketFor(
        "file-manager",
        "/download?path=%2Fetc%2Fhosts",
      );
      const result = await call(plugin, `${url}&_download=${ticket}`, method);
      expect(result.status).toBe(401);
      expect(result.next).not.toHaveBeenCalled();
    }
  });
});

describe("login policy on sessions", () => {
  const sign = (sessionId: string) =>
    jwt.sign({ userId: "user-1", sessionId }, jwtSecret, { expiresIn: "1h" });

  it("caps the lifetime and stores the idle timeout and restriction", async () => {
    const token = await authManager.generateJWTToken("user-1", {
      rememberMe: true,
      deviceType: "web",
      deviceInfo: "Firefox",
      maxAgeSeconds: 600,
      idleTimeoutSeconds: 300,
      restriction: "second-factor-setup",
    });
    const payload = jwt.decode(token) as { iat: number; exp: number };
    expect(payload.exp - payload.iat).toBe(600);
    expect(mocks.created[0]).toMatchObject({
      idleTimeout: 300,
      restriction: "second-factor-setup",
    });
    const lifetime =
      new Date(mocks.created[0].expiresAt as string).getTime() -
      new Date(mocks.created[0].createdAt as string).getTime();
    expect(lifetime).toBe(600_000);
  });

  it("never puts the idle rule on a session no person signed in with", async () => {
    await authManager.issuePluginSession("user-1", {
      pluginId: "scim",
      purpose: "directory",
      ttlSeconds: 3600,
    });
    await authManager.issueApiKeySocketTicket("user-1", "key-12345678");
    // How the desktop app signs itself in, and how a sync link does.
    await authManager.generateJWTToken("user-1", {
      deviceType: "desktop",
      deviceInfo: "Termix Desktop (local)",
      rememberMe: true,
    });
    await authManager.generateJWTToken("user-1", {
      expiresIn: "365d",
      deviceType: "desktop",
      deviceInfo: "Laptop (sync)",
    });
    expect(mocks.created).toHaveLength(4);
    for (const session of mocks.created) {
      expect(session.idleTimeout ?? null).toBeNull();
      expect(session.restriction ?? null).toBeNull();
    }
  });

  it("ends a session idle past its timeout and keeps an active one", async () => {
    expect(await authManager.verifyJWTToken(sign("idle"))).toBeNull();
    expect(mocks.revoke).toHaveBeenCalledWith("idle");
    expect(await authManager.verifyJWTToken(sign("active"))).not.toBeNull();
  });

  it("saves activity often enough that a short idle limit is not cut early", async () => {
    const middleware = authManager.createAuthMiddleware();
    const call = (id: string) =>
      middleware(
        {
          cookies: { jwt: sign(id) },
          headers: {},
          originalUrl: "/x",
          url: "/x",
        } as never,
        {} as never,
        vi.fn(),
      );
    await call("active");
    expect(mocks.touch).toHaveBeenLastCalledWith("active", undefined, 5_000);
    await call("plain");
    expect(mocks.touch).toHaveBeenLastCalledWith("plain", undefined, undefined);
  });

  it("only lets a setup session reach setup routes", async () => {
    const middleware = authManager.createAuthMiddleware();
    const call = async (url: string) => {
      const res = {
        statusCode: 200,
        body: undefined as unknown,
        status(code: number) {
          res.statusCode = code;
          return res;
        },
        json(body: unknown) {
          res.body = body;
          return res;
        },
        clearCookie() {
          return res;
        },
      };
      const next = vi.fn();
      await middleware(
        {
          cookies: { jwt: sign("setup") },
          headers: {},
          originalUrl: url,
          url,
        } as never,
        res as never,
        next,
      );
      return { res, next };
    };

    const blocked = await call("/host/db/host");
    expect(blocked.res.statusCode).toBe(403);
    expect(blocked.res.body).toMatchObject({
      code: "SECOND_FACTOR_SETUP_REQUIRED",
    });
    expect(blocked.next).not.toHaveBeenCalled();

    const me = await call("/users/me");
    expect(me.next).toHaveBeenCalled();
  });

  it("allows second factor plugins' routes and nothing else", () => {
    const dispose = registerSecondFactor({
      id: "key",
      pluginId: "keys",
      labelKey: "key",
      isEnrolled: async () => false,
      verify: async () => true,
    });
    try {
      expect(allowsSetupSession("/plugin-api/keys/register")).toBe(true);
      expect(allowsSetupSession("/plugin-api/other/thing")).toBe(false);
      expect(allowsSetupSession("/users/logout")).toBe(true);
      expect(allowsSetupSession("/users/me/token")).toBe(false);
      expect(allowsSetupSession("/credentials")).toBe(false);
    } finally {
      dispose();
    }
  });
});
