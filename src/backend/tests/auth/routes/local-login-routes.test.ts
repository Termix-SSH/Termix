import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  registration: true,
  passwordProblem: null as { error: string } | null,
  register: vi.fn(),
  proxyLogin: vi.fn(),
  verifyPassword: vi.fn(),
  respond: vi.fn(),
  redirect: null as string | null,
  refusal: null as string | null,
  users: [] as Array<{ id: string; username: string; isAdmin: boolean }>,
  auth: {
    logoutUser: vi.fn(async () => {}),
    registerUser: vi.fn(async () => {}),
    verifyJWTToken: vi.fn(),
    generateJWTToken: vi.fn(async () => "fresh-token"),
    getSecureCookieOptions: (_req: unknown, maxAge?: number) => ({
      httpOnly: true,
      maxAge,
    }),
    getClearCookieOptions: () => ({ httpOnly: true }),
  },
}));

vi.mock("../../../logging/logger.js", () => ({
  authLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentUserRepository: () => ({ listAll: async () => h.users }),
}));
vi.mock("../../../database/repositories/user-repository.js", () => ({
  isUsernameTaken: (error: Error) => error.message === "taken",
}));
vi.mock("../../../sync/shown-identity.js", () => ({
  shownIdentity: async (user: { username: string; isAdmin: boolean }) => user,
}));
vi.mock("../../../sync/active-account.js", () => ({
  getSavedActiveUserId: async () => null,
}));
vi.mock("../../../users/auth-settings.js", () => ({
  isRegistrationAllowed: () => h.registration,
}));
vi.mock("../../../users/password-rules.js", () => ({
  checkNewPassword: async () => h.passwordProblem,
}));
vi.mock("../../../users/register-user.js", () => ({
  registerLocalUser: h.register,
}));
vi.mock("../../../auth/passwords.js", () => ({ answerIfBusy: () => false }));
vi.mock("../../../auth/auth-manager.js", () => ({
  AuthManager: { getInstance: () => h.auth },
}));
vi.mock("../../../auth/desktop-auto-session.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  desktopAutoSessionRefusal: () => h.refusal,
}));
vi.mock("../../../auth/trusted-proxy-login.js", () => ({
  loginProxyUser: h.proxyLogin,
}));
vi.mock("../../../auth/builtin-login-methods.js", () => ({
  verifyPasswordLogin: h.verifyPassword,
}));
vi.mock("../../../auth/logout-redirect.js", () => ({
  logoutRedirectFor: async () => h.redirect,
}));
vi.mock("../../../auth/login-pipeline.js", () => ({
  respondWithLogin: h.respond,
  sendLoginError: (res: express.Response, error: Error) =>
    res.status(401).json({ error: error.message }),
}));

import { registerLocalLoginRoutes } from "../../../auth/routes/local-login-routes.js";

let base: string;
let close: () => Promise<void>;

beforeEach(async () => {
  vi.clearAllMocks();
  h.registration = true;
  h.passwordProblem = null;
  h.redirect = null;
  h.refusal = null;
  h.users = [{ id: "u1", username: "ann", isAdmin: true }];
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerLocalLoginRoutes(router, (req, _res, next) => {
    Object.assign(req, { userId: "u1", sessionId: "s1" });
    next();
  });
  app.use("/users", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/users`;
  close = () => new Promise((resolve) => server.close(() => resolve()));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await close();
});

async function post(
  path: string,
  body: unknown = {},
  headers: Record<string, string> = {},
) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: await res.json(),
    cookies: res.headers.getSetCookie(),
  };
}

describe("signing up", () => {
  const ann = { username: "ann", password: "long enough" };

  it("creates the account", async () => {
    h.register.mockResolvedValue({ isFirstUser: true });
    const res = await post("/create", ann);
    expect(res.status).toBe(200);
    expect(res.body.is_admin).toBe(true);
    expect(h.register.mock.calls[0].slice(1)).toEqual(["ann", "long enough"]);
  });

  it("creates nothing while sign up is off or the input is bad", async () => {
    expect((await post("/create", { username: "ann" })).status).toBe(400);
    expect((await post("/create", { ...ann, username: "a\nb" })).status).toBe(
      400,
    );
    h.passwordProblem = { error: "too short" };
    expect((await post("/create", ann)).body.error).toBe("too short");
    h.registration = false;
    expect((await post("/create", ann)).status).toBe(403);
    expect(h.register).not.toHaveBeenCalled();
  });

  it("says when the name is taken, also when two sign up at once", async () => {
    h.register.mockResolvedValueOnce({ status: 409, error: "exists" });
    expect((await post("/create", ann)).status).toBe(409);
    h.register.mockRejectedValueOnce(new Error("taken"));
    expect((await post("/create", ann)).status).toBe(409);
    h.register.mockRejectedValueOnce(new Error("disk full"));
    const res = await post("/create", ann);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("disk full");
  });
});

describe("signing in through a trusted proxy", () => {
  const headers = {
    "x-forwarded-username": "ann",
    "x-forwarded-role": "staff",
  };
  const turnOn = (proxies = "127.0.0.1") => {
    vi.stubEnv("TRUSTED_PROXY_AUTH_ENABLED", "true");
    vi.stubEnv("TRUSTED_PROXY_AUTH_TRUSTED_PROXIES", proxies);
    vi.stubEnv("TRUSTED_PROXY_AUTH_ROLE_MAP", '{"staff":"user"}');
  };

  it("ignores the headers while it is off", async () => {
    vi.stubEnv("TRUSTED_PROXY_AUTH_ENABLED", "false");
    const res = await post("/proxy-login", {}, headers);
    expect(res.body).toEqual({ enabled: false });
    expect(res.cookies).toEqual([]);
    expect(h.proxyLogin).not.toHaveBeenCalled();
  });

  it("refuses other addresses, missing headers and unknown roles", async () => {
    turnOn("10.9.9.9");
    expect((await post("/proxy-login", {}, headers)).status).toBe(403);
    turnOn();
    expect((await post("/proxy-login")).status).toBe(401);
    const stranger = { ...headers, "x-forwarded-role": "guest" };
    expect((await post("/proxy-login", {}, stranger)).status).toBe(403);
    expect(h.proxyLogin).not.toHaveBeenCalled();
  });

  it("answers 503 when it is set up wrong", async () => {
    turnOn("");
    expect((await post("/proxy-login", {}, headers)).status).toBe(503);
    expect(h.proxyLogin).not.toHaveBeenCalled();
  });

  it("signs in with a cookie, and gives only the apps the token", async () => {
    turnOn();
    h.proxyLogin.mockResolvedValue({
      token: "proxy-token",
      policy: { maxSessionSeconds: 60 },
      userRecord: { id: "u1", username: "ann", isAdmin: false },
    });
    const web = await post("/proxy-login", {}, headers);
    expect(web.body).toEqual({
      enabled: true,
      success: true,
      username: "ann",
      userId: "u1",
      is_admin: false,
    });
    expect(web.cookies[0]).toContain("jwt=proxy-token; Max-Age=60;");
    const app = await post(
      "/proxy-login",
      {},
      { ...headers, "x-electron-app": "true" },
    );
    expect(app.body.token).toBe("proxy-token");
  });

  it("passes on why an account can't sign in", async () => {
    turnOn();
    h.proxyLogin.mockResolvedValueOnce({ status: 409, error: "uses 2FA" });
    expect(await post("/proxy-login", {}, headers)).toMatchObject({
      status: 409,
      body: { error: "uses 2FA" },
      cookies: [],
    });
    h.proxyLogin.mockRejectedValueOnce(new Error("boom"));
    expect((await post("/proxy-login", {}, headers)).status).toBe(500);
  });
});

describe("signing in and out", () => {
  it("hands a right password to the login steps", async () => {
    const identity = { userId: "u1" };
    h.verifyPassword.mockResolvedValue(identity);
    h.respond.mockImplementation(async (_req, res) => res.json({ ok: true }));
    await post("/login", { username: "ann", password: "x", rememberMe: true });
    expect(h.respond.mock.calls[0].slice(2)).toEqual([
      identity,
      { methodId: "password", rememberMe: true },
    ]);
  });

  it("stops at a wrong password", async () => {
    h.verifyPassword.mockRejectedValue(new Error("wrong"));
    expect((await post("/login", { username: "ann" })).status).toBe(401);
    expect(h.respond).not.toHaveBeenCalled();
  });

  it("ends the session, clears the cookie and says where to go", async () => {
    h.redirect = "https://id.example/logout";
    const res = await post("/logout");
    expect(h.auth.logoutUser).toHaveBeenCalledWith("u1", "s1");
    expect(res.body.redirectUrl).toBe("https://id.example/logout");
    expect(res.cookies[0]).toMatch(/^jwt=;/);
    h.auth.logoutUser.mockRejectedValueOnce(new Error("boom"));
    expect((await post("/logout")).status).toBe(500);
  });
});

describe("the desktop app's own session", () => {
  it("is refused from anywhere else", async () => {
    h.refusal = "not loopback";
    const res = await post("/internal/auto-session");
    expect(res.status).toBe(403);
    expect(res.cookies).toEqual([]);
    expect(h.auth.generateJWTToken).not.toHaveBeenCalled();
  });

  it("needs a local account", async () => {
    h.users = [];
    expect((await post("/internal/auto-session")).status).toBe(403);
  });

  it("makes a session, and keeps one that still works", async () => {
    const made = await post("/internal/auto-session");
    expect(made.body).toMatchObject({ username: "ann", token: "fresh-token" });
    expect(made.cookies[0]).toContain("jwt=fresh-token");

    const bearer = { authorization: "Bearer old-token" };
    h.auth.verifyJWTToken.mockResolvedValueOnce({ userId: "u1" });
    const kept = await post("/internal/auto-session", {}, bearer);
    expect(kept.body.token).toBe("old-token");
    h.auth.verifyJWTToken.mockResolvedValueOnce({ userId: "someone else" });
    const other = await post("/internal/auto-session", {}, bearer);
    expect(other.body.token).toBe("fresh-token");
  });
});
