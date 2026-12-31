import crypto from "node:crypto";
import {
  Client,
  admin,
  anonymous,
  base,
  sessionToken,
  signIn,
  unique,
  user,
  userInfo,
} from "./helpers/client.ts";
import { Socket } from "./helpers/socket.ts";
import { totpCode } from "./helpers/totp.ts";

const TERMINAL = "/plugin-ws/ssh-terminal/terminal";

const PASSWORD = "E2e-Passw0rd!api";

/** An account of its own, so a test can change it freely. */
async function account() {
  const username = unique("acct");
  await admin().post("/users/admin-create", { username, password: PASSWORD });
  return { username, client: await signIn(username, PASSWORD) };
}

const remove = (username: string) =>
  admin().delete("/users/delete-user", { username });

describe("before sign in", () => {
  it("says how to sign in", async () => {
    const guest = anonymous();
    expect(await guest.get("/users/auth/methods")).toMatchObject({
      methods: expect.arrayContaining([
        expect.objectContaining({
          id: expect.any(String),
          kind: expect.any(String),
        }),
      ]),
    });
    expect(await guest.get("/users/setup-required")).toMatchObject({
      setup_required: false,
    });
    expect(await guest.get("/users/registration-allowed")).toEqual({
      allowed: expect.any(Boolean),
    });
    expect(await guest.get("/users/password-login-allowed")).toMatchObject({
      allowed: true,
    });
  });

  it("names the single sign on server without its secret", async () => {
    const sso = await anonymous().get("/plugin-api/sso/config");
    if (sso === null) return;
    expect(Object.keys(sso).sort()).toEqual([
      "authorization_url",
      "client_id",
      "issuer_url",
      "scopes",
    ]);
  });
});

describe("password login", () => {
  it("gives a session that works until logout", async () => {
    const { username, client } = await account();
    expect(await client.get("/users/me")).toMatchObject({
      userId: expect.any(String),
      username,
      is_admin: false,
    });
    await client.post("/users/logout");
    await client.want(401, "GET", "/users/me");
    await remove(username);
  });

  it("refuses a wrong password and missing fields the same way each time", async () => {
    const wrong = await anonymous().want(401, "POST", "/users/login", {
      body: { username: userInfo().username, password: "nope" },
    });
    expect(wrong.json.error).toEqual(expect.any(String));
    expect(sessionToken(wrong)).toBeNull();
    const nobody = await anonymous().want(401, "POST", "/users/login", {
      body: { username: unique("nobody"), password: "nope" },
    });
    expect(nobody.json.error).toBe(wrong.json.error);
    await anonymous().want(400, "POST", "/users/login", { body: {} });
  });

  it("refuses calls without a login", async () => {
    for (const path of [
      "/users/me",
      "/host/db/host",
      "/credentials",
      "/open-tabs",
    ])
      await anonymous().want(401, "GET", path);
  });
});

describe("two step codes", () => {
  it("sets up, asks at login, takes a backup code, and turns off", async () => {
    const { username, client } = await account();
    const setup = await client.post("/plugin-api/totp/setup");
    expect(setup).toMatchObject({
      secret: expect.any(String),
      qr_code: expect.stringMatching(/^data:image/),
    });
    await client.want(400, "POST", "/plugin-api/totp/enable", { body: {} });
    const enabled = await client.post("/plugin-api/totp/enable", {
      totp_code: totpCode(setup.secret),
    });
    expect(enabled.backup_codes.length).toBeGreaterThan(4);

    const ask = () =>
      anonymous().want(200, "POST", "/users/login", {
        body: { username, password: PASSWORD, rememberMe: true },
      });
    const asked = await ask();
    expect(asked.json).toMatchObject({
      requires_totp: true,
      temp_token: expect.any(String),
    });
    expect(sessionToken(asked)).toBeNull();
    // The half login opens nothing on its own.
    const half = new Client(asked.json.temp_token);
    for (const [method, path] of [
      ["GET", "/users/me"],
      ["GET", "/host/db/host"],
      ["GET", "/users/sessions"],
      ["POST", "/users/api-keys"],
      ["POST", "/users/change-password"],
      ["POST", "/plugin-api/totp/disable"],
      ["POST", "/sync/v2/link"],
    ] as const)
      await half.want(401, method, path, {
        body: method === "POST" ? {} : undefined,
      });
    const socket = await Socket.open(TERMINAL, half.token).catch(() => null);
    if (socket) await expect.poll(() => socket.closed?.code).toBe(1008);

    const verify = (temp_token: string, code: string, path: string) =>
      anonymous().call("POST", path, {
        body: { temp_token, code, totp_code: code, rememberMe: true },
      });
    const OLD = "/users/totp/verify-login";
    const NEW = "/users/auth/second-factor/totp/verify";
    expect((await verify(asked.json.temp_token, "000000", NEW)).status).toBe(
      401,
    );
    for (const [index, path] of [OLD, NEW].entries()) {
      const done = await verify(
        (await ask()).json.temp_token,
        enabled.backup_codes[index],
        path,
      );
      expect(done.status).toBe(200);
      const token = sessionToken(done);
      expect(token).toBeTruthy();
      await new Client(token).get("/users/me");
    }
    // A backup code works once.
    expect(
      (
        await verify(
          (await ask()).json.temp_token,
          enabled.backup_codes[0],
          NEW,
        )
      ).status,
    ).toBe(401);
    await remove(username);
  });

  it("makes new backup codes and turns off with a code", async () => {
    const { username, client } = await account();
    const { secret } = await client.post("/plugin-api/totp/setup");
    await client.post("/plugin-api/totp/enable", {
      totp_code: totpCode(secret),
    });
    const codes = await client.call("POST", "/plugin-api/totp/backup-codes", {
      body: { password: PASSWORD, totp_code: totpCode(secret, 1) },
    });
    expect(codes.status).toBe(200);
    expect(codes.json.backup_codes.length).toBeGreaterThan(4);
    await client.want(200, "POST", "/plugin-api/totp/disable", {
      body: { totp_code: codes.json.backup_codes[0], password: PASSWORD },
    });
    await signIn(username, PASSWORD);
    await remove(username);
  });
});

describe("account", () => {
  it("changes the password and refuses the old one", async () => {
    const { username, client } = await account();
    await client.want(400, "POST", "/users/change-password", { body: {} });
    await client.want(401, "POST", "/users/change-password", {
      body: { oldPassword: "wrong", newPassword: "Another-Passw0rd!" },
    });
    await client.post("/users/change-password", {
      oldPassword: PASSWORD,
      newPassword: "Another-Passw0rd!",
    });
    await anonymous().want(401, "POST", "/users/login", {
      body: { username, password: PASSWORD },
    });
    await signIn(username, "Another-Passw0rd!");
    await remove(username);
  });

  it("deletes itself with the right password only", async () => {
    const { username, client } = await account();
    await client.want(401, "DELETE", "/users/delete-account", {
      body: { password: "wrong" },
    });
    await client.delete("/users/delete-account", { password: PASSWORD });
    await anonymous().want(401, "POST", "/users/login", {
      body: { username, password: PASSWORD },
    });
  });

  it("starts a password reset without saying who exists", async () => {
    const start = (username: string) =>
      anonymous().call("POST", "/users/initiate-reset", { body: { username } });
    const known = await start(userInfo().username);
    const unknown = await start(unique("nobody"));
    expect(known.status).toBe(unknown.status);
    await anonymous().want(400, "POST", "/users/initiate-reset", { body: {} });
    const code = await anonymous().call("POST", "/users/verify-reset-code", {
      body: { username: userInfo().username, resetCode: "000000" },
    });
    expect([400, 401]).toContain(code.status);
    const finish = await anonymous().call("POST", "/users/complete-reset", {
      body: {
        username: userInfo().username,
        tempToken: "nope",
        newPassword: "Another-Passw0rd!",
      },
    });
    expect([400, 401]).toContain(finish.status);
  });

  it("hands a browser login to the app only with its verifier", async () => {
    await anonymous().want(400, "POST", "/users/auth/app-handoff/redeem", {
      body: {},
    });
    const answer = await anonymous().call(
      "POST",
      "/users/auth/app-handoff/redeem",
      {
        body: {
          code: crypto.randomBytes(32).toString("base64url"),
          verifier: crypto.randomBytes(32).toString("base64url"),
        },
      },
    );
    expect([400, 401]).toContain(answer.status);
  });
});

describe("sessions and users", () => {
  it("lists and ends sessions", async () => {
    const { username, client } = await account();
    const other = await signIn(username, PASSWORD);
    const { sessions } = await client.get("/users/sessions");
    expect(sessions.length).toBe(2);
    expect(sessions[0]).toMatchObject({
      id: expect.any(String),
      userId: expect.any(String),
      deviceType: expect.any(String),
      deviceInfo: expect.any(String),
      createdAt: expect.any(String),
      expiresAt: expect.any(String),
    });
    await user().want(403, "DELETE", `/users/sessions/${sessions[0].id}`);
    await client.post("/users/sessions/revoke-all", { exceptCurrent: true });
    await other.want(401, "GET", "/users/me");
    const [left] = (await client.get("/users/sessions")).sessions;
    await client.delete(`/users/sessions/${left.id}`);
    await client.want(401, "GET", "/users/me");
    await remove(username);
  });

  it("cuts a turned off account off at once, open sockets too", async () => {
    const { username, client } = await account();
    const { userId } = await client.get("/users/me");
    const socket = await Socket.open(TERMINAL, client.token);
    expect(socket.closed).toBeNull();
    const events = await fetch(`${base()}/events?topics=jobs`, {
      headers: { authorization: `Bearer ${client.token}` },
      signal: AbortSignal.timeout(20_000),
    });
    expect(events.status).toBe(200);

    await admin().post(`/users/admin/${userId}/disable`);
    // Well under the half minute between two looks at open sockets.
    await expect.poll(() => socket.closed?.code, { timeout: 3_000 }).toBe(1008);
    // Reads to its end, which only comes when the server ends it.
    await events.text();
    await client.want(401, "GET", "/users/me");
    const again = await Socket.open(TERMINAL, client.token).catch(() => null);
    if (again) await expect.poll(() => again.closed?.code).toBe(1008);
    const login = await anonymous().call("POST", "/users/login", {
      body: { username, password: PASSWORD },
    });
    expect(login.status).toBeGreaterThanOrEqual(400);
    expect(sessionToken(login)).toBeNull();
    await remove(username);
  });

  it("lets only an admin list and change users", async () => {
    const { username, client } = await account();
    const { users } = await admin().get("/users/list");
    expect(users).toContainEqual(expect.objectContaining({ username }));
    for (const [method, path, body] of [
      ["POST", "/users/make-admin", { username }],
      ["POST", "/users/remove-admin", { username }],
      ["DELETE", "/users/delete-user", { username }],
      ["PATCH", "/users/registration-allowed", { allowed: true }],
      ["PATCH", "/users/password-login-allowed", { allowed: true }],
    ] as const)
      await client.want(403, method, path, { body });

    await admin().post("/users/make-admin", { username });
    expect((await client.get("/users/me")).is_admin).toBe(true);
    // Losing the role ends the sessions the account had with it.
    await admin().post("/users/remove-admin", { username });
    await client.want(401, "GET", "/users/me");
    const again = await signIn(username, PASSWORD);
    expect((await again.get("/users/me")).is_admin).toBe(false);
    await admin().want(404, "POST", "/users/make-admin", {
      body: { username: unique("nobody") },
    });
    await remove(username);
  });

  it("turns registration on and off", async () => {
    const before = (await anonymous().get("/users/registration-allowed"))
      .allowed;
    await admin().patch("/users/registration-allowed", { allowed: !before });
    expect(await anonymous().get("/users/registration-allowed")).toEqual({
      allowed: !before,
    });
    await admin().patch("/users/registration-allowed", { allowed: before });
    await admin().want(400, "PATCH", "/users/registration-allowed", {
      body: { allowed: "yes" },
    });
  });
});

describe("api keys", () => {
  it("makes a key that works until it is deleted", async () => {
    const me = await admin().get("/users/me");
    const name = unique("key");
    const answer = await admin().call("POST", "/users/api-keys", {
      body: { name, userId: me.userId, expiresAt: null },
    });
    expect(answer.status).toBe(201);
    const key = answer.json.apiKey ?? answer.json;
    expect(key.token).toMatch(/^tmx_/);
    const { apiKeys } = await admin().get("/users/api-keys");
    const listed = apiKeys.find((entry) => entry.name === name);
    expect(listed).toMatchObject({
      id: key.id,
      userId: me.userId,
      tokenPrefix: expect.any(String),
      isActive: true,
    });
    expect(JSON.stringify(apiKeys)).not.toContain(key.token);
    await new Client(key.token).get("/host/db/host");
    await admin().delete(`/users/api-keys/${key.id}`);
    await new Client(key.token).want(401, "GET", "/host/db/host");
    await admin().want(404, "DELETE", `/users/api-keys/${key.id}`);
    await admin().want(400, "POST", "/users/api-keys", { body: {} });
    await user().want(403, "GET", "/users/api-keys");
  });
});
