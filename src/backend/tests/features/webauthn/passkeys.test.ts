import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const webauthn = vi.hoisted(() => ({
  verifyRegistration: vi.fn(),
  verifyAuthentication: vi.fn(),
  registrationOptions: vi.fn(),
  authenticationOptions: vi.fn(),
}));

vi.mock("@simplewebauthn/server", () => ({
  generateRegistrationOptions: webauthn.registrationOptions,
  generateAuthenticationOptions: webauthn.authenticationOptions,
  verifyRegistrationResponse: webauthn.verifyRegistration,
  verifyAuthenticationResponse: webauthn.verifyAuthentication,
}));

vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);
vi.mock("../../../database/repositories/factory.js", () =>
  import("../../fixtures/feature-harness.js").then(
    (m) => m.mockRepositoryFactory,
  ),
);
vi.mock("../../../auth/core-auth.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockCoreAuth),
);
vi.mock("../../../auth/login-rate-limiter.js", () =>
  import("../../fixtures/feature-harness.js").then(
    (m) => m.mockLoginRateLimiter,
  ),
);
vi.mock("../../../audit/audit-logger.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockAuditLogger),
);
vi.mock("../../../database/db/connection.js", () => ({ getDb: vi.fn() }));

import {
  featureCoreMocks,
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import {
  getLoginMethod,
  getSecondFactor,
  getWebAuthnCeremony,
} from "../../../auth/registry.js";
import { manifest } from "../../../features/webauthn/manifest.js";
import { migrations } from "../../../features/webauthn/migrations.js";
import { requestOrigin } from "../../../features/webauthn/passkeys.js";

type TestServer = FeatureServer;

const load = () => import("../../../features/webauthn/index.js");

function startServer(
  options: { before?: (sqlite: FeatureServer["sqlite"]) => void } = {},
): Promise<TestServer> {
  return startFeature({
    manifest,
    migrations,
    load,
    before: options.before,
    headers: { origin: "https://termix.test" },
  });
}

let server: TestServer | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  webauthn.registrationOptions.mockImplementation(async (input) => ({
    challenge: "reg-challenge",
    rp: { name: input.rpName, id: input.rpID },
  }));
  webauthn.authenticationOptions.mockImplementation(async (input) => ({
    challenge: "auth-challenge",
    allowCredentials: input.allowCredentials,
  }));
  webauthn.verifyRegistration.mockResolvedValue({
    verified: true,
    registrationInfo: {
      credential: {
        id: "cred-1",
        publicKey: new Uint8Array([1, 2, 3]),
        counter: 0,
      },
      credentialDeviceType: "multiDevice",
      credentialBackedUp: true,
    },
  });
  webauthn.verifyAuthentication.mockResolvedValue({
    verified: true,
    authenticationInfo: {
      newCounter: 5,
      userVerified: true,
      credentialBackedUp: true,
      credentialDeviceType: "multiDevice",
    },
  });
});

afterEach(async () => {
  await server?.close();
  server = null;
});

function passkeyMethod(_target: TestServer) {
  const method = getLoginMethod("passkey");
  if (!method?.verify) throw new Error("passkey method not registered");
  return method;
}

async function registerPasskey(target: TestServer, user = "user-1") {
  const options = await target.request("POST", "/register/options", {
    user,
    body: { userVerification: "required" },
  });
  expect(options.status).toBe(200);
  const verify = await target.request("POST", "/register/verify", {
    user,
    body: {
      challengeId: options.body.challengeId,
      name: "Laptop",
      response: { id: "cred-1", response: { transports: ["internal"] } },
    },
  });
  expect(verify.status).toBe(200);
}

async function loginWith(
  target: TestServer,
  body: Record<string, unknown> = {},
) {
  const options = await target.request("POST", "/authenticate/options", {
    user: "",
    body,
  });
  expect(options.status).toBe(200);
  return passkeyMethod(target).verify!(
    {
      body: {
        challengeId: options.body.challengeId,
        response: { id: "cred-1" },
      },
      query: {},
      headers: {},
    },
    null,
  );
}

const clientData = (origin: string) =>
  Buffer.from(JSON.stringify({ origin })).toString("base64url");

const PROOF = {
  response: {
    id: "cred-1",
    response: { clientDataJSON: clientData("https://termix.test") },
  },
};

async function turnOn(target: TestServer) {
  await target.request("POST", "/second-factor/proof-options");
  const on = await target.request("POST", "/second-factor/enable", {
    body: PROOF,
  });
  expect(on.status).toBe(200);
}

describe("registration", () => {
  it("registers a passkey for the caller and lists it", async () => {
    server = await startServer();
    await registerPasskey(server);

    expect(webauthn.registrationOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        rpName: "Termix Test",
        rpID: "termix.test",
        userName: "user-1",
      }),
    );
    const list = await server.request("GET", "/credentials");
    expect(list.body.credentials).toEqual([
      expect.objectContaining({
        name: "Laptop",
        deviceType: "multiDevice",
        backedUp: true,
        transports: ["internal"],
        userVerification: "required",
      }),
    ]);
    expect(
      (await server.request("GET", "/credentials", { user: "user-2" })).body
        .credentials,
    ).toEqual([]);
  });

  it("refuses a challenge issued to someone else", async () => {
    server = await startServer();
    const options = await server.request("POST", "/register/options", {
      body: {},
    });
    const verify = await server.request("POST", "/register/verify", {
      user: "user-2",
      body: { challengeId: options.body.challengeId, response: { id: "x" } },
    });
    expect(verify.status).toBe(400);
  });

  it("refuses a failed attestation", async () => {
    server = await startServer();
    webauthn.verifyRegistration.mockResolvedValue({ verified: false });
    const options = await server.request("POST", "/register/options", {
      body: {},
    });
    const verify = await server.request("POST", "/register/verify", {
      body: { challengeId: options.body.challengeId, response: { id: "x" } },
    });
    expect(verify.status).toBe(400);
  });

  it("deletes only the caller's own passkey", async () => {
    server = await startServer();
    await registerPasskey(server);
    const [{ id }] = (await server.request("GET", "/credentials")).body
      .credentials;
    await server.request("DELETE", `/credentials/${id}`, { user: "user-2" });
    expect(
      (await server.request("GET", "/credentials")).body.credentials,
    ).toHaveLength(1);
    await server.request("DELETE", `/credentials/${id}`);
    expect(
      (await server.request("GET", "/credentials")).body.credentials,
    ).toHaveLength(0);
  });
});

describe("login", () => {
  it("says who signed in and counts a verified user as the second factor", async () => {
    server = await startServer();
    await registerPasskey(server);
    const identity = await loginWith(server);
    expect(identity).toMatchObject({
      kind: "user",
      userId: "user-1",
      mfaSatisfied: true,
    });
    const row = server.sqlite
      .prepare("SELECT counter, last_used_at FROM p_webauthn_credentials")
      .get() as { counter: number; last_used_at: string | null };
    expect(row.counter).toBe(5);
    expect(row.last_used_at).toBeTruthy();
  });

  it("leaves the second factor to core when the user was not verified", async () => {
    server = await startServer();
    await registerPasskey(server);
    webauthn.verifyAuthentication.mockResolvedValue({
      verified: true,
      authenticationInfo: {
        newCounter: 1,
        userVerified: false,
        credentialBackedUp: false,
        credentialDeviceType: "singleDevice",
      },
    });
    expect(await loginWith(server)).toMatchObject({ mfaSatisfied: false });
  });

  it("scopes the options to a username and 404s without passkeys", async () => {
    server = await startServer();
    await registerPasskey(server);
    const options = await server.request("POST", "/authenticate/options", {
      user: "",
      body: { username: "user-1" },
    });
    expect(options.body.options.allowCredentials).toEqual([
      { id: "cred-1", transports: ["internal"] },
    ]);
    expect(
      (
        await server.request("POST", "/authenticate/options", {
          user: "",
          body: { username: "user-2" },
        })
      ).status,
    ).toBe(404);
  });

  it("refuses a passkey that belongs to another user than asked for", async () => {
    server = await startServer();
    await registerPasskey(server);
    const options = await server.request("POST", "/authenticate/options", {
      user: "",
      body: { username: "user-1" },
    });
    server.sqlite.exec("UPDATE p_webauthn_credentials SET user_id = 'user-2'");
    await expect(
      passkeyMethod(server).verify!(
        {
          body: {
            challengeId: options.body.challengeId,
            response: { id: "cred-1" },
          },
          query: {},
          headers: {},
        },
        null,
      ),
    ).rejects.toMatchObject({ status: 401 });
  });

  it("refuses an unknown passkey and a failed assertion", async () => {
    server = await startServer();
    await expect(loginWith(server)).rejects.toMatchObject({ status: 401 });
    await registerPasskey(server);
    webauthn.verifyAuthentication.mockRejectedValue(new Error("bad sig"));
    await expect(loginWith(server)).rejects.toMatchObject({ status: 401 });
  });

  it("uses a challenge only once", async () => {
    server = await startServer();
    await registerPasskey(server);
    const options = await server.request("POST", "/authenticate/options", {
      user: "",
      body: {},
    });
    const request = {
      body: {
        challengeId: options.body.challengeId,
        response: { id: "cred-1" },
      },
      query: {},
      headers: {},
    };
    await passkeyMethod(server).verify!(request, null);
    await expect(
      passkeyMethod(server).verify!(request, null),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("passkey sign in switch", () => {
  it("is on by default and says so on the public route", async () => {
    server = await startServer();
    const options = await server.request("GET", "/login-options", {
      user: "",
    });
    expect(options.body).toEqual({ passwordless: true, onSsoPage: true });
  });

  it("reports when the button is hidden on the single sign-on page", async () => {
    server = await startServer();
    await server.ctx.settings.set("passkeysOnSsoPage", false);
    const options = await server.request("GET", "/login-options", {
      user: "",
    });
    expect(options.body).toEqual({ passwordless: true, onSsoPage: false });
  });

  it("refuses options and logins once an admin turns it off", async () => {
    server = await startServer();
    await registerPasskey(server);
    await server.ctx.settings.set("passwordlessLogin", false);

    const options = await server.request("GET", "/login-options", {
      user: "",
    });
    expect(options.body).toEqual({ passwordless: false, onSsoPage: true });
    const start = await server.request("POST", "/authenticate/options", {
      user: "",
      body: {},
    });
    expect(start.status).toBe(403);
    await expect(
      passkeyMethod(server).verify!(
        {
          body: { challengeId: "x", response: { id: "cred-1" } },
          query: {},
          headers: {},
        } as never,
        null,
      ),
    ).rejects.toThrow(/turned off/);
  });
});

describe("security key step", () => {
  function factor(_target: TestServer) {
    const found = getSecondFactor("webauthn", "security-key");
    if (!found) throw new Error("security-key factor not registered");
    return found;
  }

  it("is off until the user turns it on, and needs a key first", async () => {
    server = await startServer();
    expect(await factor(server).isEnrolled("user-1")).toBe(false);
    const refused = await server.request("POST", "/second-factor/enable");
    expect(refused.status).toBe(400);

    await registerPasskey(server);
    expect(await factor(server).isEnrolled("user-1")).toBe(false);
    // Having a key is not enough: it has to answer on this address.
    expect((await server.request("POST", "/second-factor/enable")).status).toBe(
      400,
    );
    expect(
      (await server.request("POST", "/second-factor/enable", { body: PROOF }))
        .status,
    ).toBe(401);
    expect(await factor(server).isEnrolled("user-1")).toBe(false);
    await turnOn(server);
    expect(await factor(server).isEnrolled("user-1")).toBe(true);
    expect(featureCoreMocks.enrollments.has("user-1:security-key")).toBe(true);
    expect((await server.request("GET", "/second-factor")).body).toEqual({
      enabled: true,
      keys: 1,
    });
  });

  it("checks the key with the origin the browser signed", async () => {
    server = await startServer();
    await registerPasskey(server);
    const options = await factor(server).challenge!("user-1");
    expect(options).toMatchObject({ challenge: "auth-challenge" });
    expect(options).not.toHaveProperty("rpId");

    const ok = await factor(server).verify("user-1", {
      response: {
        id: "cred-1",
        response: { clientDataJSON: clientData("https://termix.test") },
      },
    });
    expect(ok).toBe(true);
    expect(webauthn.verifyAuthentication).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedChallenge: "auth-challenge",
        expectedOrigin: "https://termix.test",
        expectedRPID: "termix.test",
      }),
    );
  });

  it("refuses another user's key, a reused challenge and a failed check", async () => {
    server = await startServer();
    await registerPasskey(server);
    const body = {
      response: {
        id: "cred-1",
        response: { clientDataJSON: clientData("https://termix.test") },
      },
    };
    await factor(server).challenge!("user-2");
    expect(await factor(server).verify("user-2", body)).toBe(false);

    await factor(server).challenge!("user-1");
    expect(await factor(server).verify("user-1", body)).toBe(true);
    expect(await factor(server).verify("user-1", body)).toBe(false);

    await factor(server).challenge!("user-1");
    webauthn.verifyAuthentication.mockRejectedValueOnce(new Error("bad"));
    expect(await factor(server).verify("user-1", body)).toBe(false);
  });

  it("needs a key tap to turn the step off or remove a key", async () => {
    server = await startServer();
    await registerPasskey(server);
    await turnOn(server);
    const listed = await server.request("GET", "/credentials");
    const id = listed.body.credentials[0].id;

    expect(
      (await server.request("POST", "/second-factor/disable")).status,
    ).toBe(400);
    expect((await server.request("DELETE", `/credentials/${id}`)).status).toBe(
      400,
    );
    // An assertion with no challenge issued first fails.
    expect(
      (await server.request("POST", "/second-factor/disable", { body: PROOF }))
        .status,
    ).toBe(401);
    expect(await factor(server).isEnrolled("user-1")).toBe(true);

    const options = await server.request(
      "POST",
      "/second-factor/proof-options",
    );
    expect(options.body.options).not.toBeNull();
    const off = await server.request("POST", "/second-factor/disable", {
      body: PROOF,
    });
    expect(off.body).toEqual({ enabled: false });
    // With the step off, removing a key asks for nothing.
    expect((await server.request("DELETE", `/credentials/${id}`)).status).toBe(
      200,
    );
    expect(
      (await server.request("POST", "/second-factor/proof-options")).body,
    ).toEqual({ options: null });
  });

  it("asks for a key that is there before another one is added", async () => {
    server = await startServer();
    await registerPasskey(server);
    await turnOn(server);
    expect((await server.request("POST", "/register/options")).status).toBe(
      400,
    );
    await server.request("POST", "/second-factor/proof-options");
    expect(
      (await server.request("POST", "/register/options", { body: PROOF }))
        .status,
    ).toBe(200);
  });

  it("turns off when the last key is deleted", async () => {
    server = await startServer();
    await registerPasskey(server);
    await turnOn(server);
    const listed = await server.request("GET", "/credentials");
    await server.request("POST", "/second-factor/proof-options");
    await server.request(
      "DELETE",
      `/credentials/${listed.body.credentials[0].id}`,
      { body: PROOF },
    );
    expect(await factor(server).isEnrolled("user-1")).toBe(false);
    expect(featureCoreMocks.enrollments.has("user-1:security-key")).toBe(false);
  });
});

describe("adoption", () => {
  const LEGACY = `
    CREATE TABLE webauthn_credentials (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      credential_id TEXT NOT NULL UNIQUE,
      public_key TEXT NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      device_type TEXT,
      backed_up INTEGER NOT NULL DEFAULT 0,
      transports TEXT,
      user_verification TEXT NOT NULL DEFAULT 'preferred',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_used_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    );`;

  it("keeps existing passkeys, which still sign in", async () => {
    server = await startServer({
      before: (sqlite) => {
        sqlite
          .prepare("INSERT INTO users (id, username) VALUES (?, ?)")
          .run("old-user", "old-user");
        sqlite.exec(LEGACY);
        sqlite.exec(`INSERT INTO webauthn_credentials
          (id, user_id, name, credential_id, public_key, counter, transports)
          VALUES ('p1', 'old-user', 'Old key', 'cred-1', 'AQID', 3, '[]')`);
      },
    });
    const tables = server.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => (row as { name: string }).name);
    expect(tables).toContain("p_webauthn_credentials");
    expect(tables).not.toContain("webauthn_credentials");
    expect(await loginWith(server)).toMatchObject({ userId: "old-user" });
  });

  it("creates the table on a fresh install", async () => {
    server = await startServer();
    expect(
      server.sqlite
        .prepare("SELECT COUNT(*) AS n FROM p_webauthn_credentials")
        .get(),
    ).toEqual({ n: 0 });
  });
});

describe("manifest", () => {
  it("refuses a login method the manifest does not list", async () => {
    await expect(
      startFeature({
        manifest: { ...manifest, contributes: { auth: {} } },
        migrations,
        load,
      }),
    ).rejects.toThrow(/contributes\.auth\.loginMethods/);
  });
});

describe("requestOrigin", () => {
  it("prefers Origin, then forwarded host and proto", () => {
    expect(requestOrigin({ origin: "https://a.test" })).toBe("https://a.test");
    expect(
      requestOrigin({
        "x-forwarded-proto": "https, http",
        "x-forwarded-host": "b.test",
        host: "internal",
      }),
    ).toBe("https://b.test");
    expect(requestOrigin({ host: "c.test:8080" })).toBe("http://c.test:8080");
  });
});

describe("steps Termix draws", () => {
  const TAP = {
    id: "cred-1",
    response: { clientDataJSON: clientData("https://termix.test") },
  };
  const request = (body: Record<string, unknown> = {}) =>
    ({
      body,
      query: {},
      headers: { origin: "https://termix.test" },
    }) as never;

  function ceremony(_target: TestServer, id: string) {
    const found = getWebAuthnCeremony("webauthn", id);
    if (!found) throw new Error(`${id} not registered`);
    return found;
  }

  async function run(
    target: TestServer,
    id: string,
    extra: Record<string, unknown>,
    response: Record<string, unknown>,
  ) {
    const step = ceremony(target, id);
    const start = await step.options({
      userId: "user-1",
      origin: "https://termix.test",
      extra,
    });
    return step.finish({
      userId: "user-1",
      origin: "https://termix.test",
      extra,
      context: start.context ?? {},
      response,
    });
  }

  it("describes the passkey button: inline, hidden when off or on the SSO page only", async () => {
    server = await startServer();
    const method = passkeyMethod(server);
    expect(method.kind).toBe("webauthn");
    expect(method.placement).toBe("inline");
    expect(await method.describe!()).toEqual([
      { id: "passkey", label: "Passkey", enabled: true },
    ]);
    await server.ctx.settings.set("passkeysOnSsoPage", false);
    expect(await method.describe!()).toEqual([
      { id: "passkey", label: "Passkey", enabled: true, views: ["password"] },
    ]);
    await server.ctx.settings.set("passwordlessLogin", false);
    expect((await method.describe!())[0].enabled).toBe(false);
    await expect(method.options!(request(), null)).rejects.toThrow(
      /turned off/,
    );
  });

  it("gives the browser options and signs in with the answer", async () => {
    server = await startServer();
    await registerPasskey(server);
    const method = passkeyMethod(server);
    const start = await method.options!(
      request({ username: " user-1 " }),
      null,
    );
    expect(start.publicKey).toMatchObject({ challenge: "auth-challenge" });
    expect(start.context).toEqual({ challengeId: expect.any(String) });
    const identity = await method.verify!(
      request({ ...start.context, response: { id: "cred-1" } }),
      null,
    );
    expect(identity).toMatchObject({ kind: "user", userId: "user-1" });
    await expect(
      method.options!(request({ username: "nobody" }), null),
    ).rejects.toThrow(/No passkeys/);
  });

  it("asks for a key tap in the security key step", async () => {
    server = await startServer();
    const found = getSecondFactor("webauthn", "security-key");
    expect(found?.prompt).toEqual({ kind: "webauthn" });
  });

  it("adds a passkey through the shell's key step", async () => {
    server = await startServer();
    expect(ceremony(server, "register").type).toBe("create");
    const result = await run(
      server,
      "register",
      { name: "Laptop", userVerification: "required" },
      { id: "cred-1", response: { transports: ["internal"] } },
    );
    expect(result).toEqual({ ok: true });
    const listed = await server.request("GET", "/credentials");
    expect(listed.body.credentials).toEqual([
      expect.objectContaining({ name: "Laptop", userVerification: "required" }),
    ]);
  });

  it("refuses a registration with a stale challenge", async () => {
    server = await startServer();
    const result = await ceremony(server, "register").finish({
      userId: "user-1",
      origin: "https://termix.test",
      extra: {},
      context: { challengeId: "made-up" },
      response: { id: "cred-1", response: {} },
    });
    expect(result).toEqual({
      ok: false,
      error: "Registration challenge expired",
    });
  });

  it("removes a key and turns the step off only after a good tap", async () => {
    server = await startServer();
    await registerPasskey(server);
    await turnOn(server);
    const listed = await server.request("GET", "/credentials");
    const id = listed.body.credentials[0].id;

    webauthn.verifyAuthentication.mockResolvedValueOnce({ verified: false });
    expect(await run(server, "remove-key", { credentialId: id }, TAP)).toEqual({
      ok: false,
      error: "The security key check failed",
    });
    expect(
      (await server.request("GET", "/credentials")).body.credentials,
    ).toHaveLength(1);

    expect(await run(server, "remove-key", { credentialId: id }, TAP)).toEqual({
      ok: true,
    });
    expect(
      (await server.request("GET", "/credentials")).body.credentials,
    ).toHaveLength(0);
    expect(featureCoreMocks.enrollments.has("user-1:security-key")).toBe(false);
  });

  it("turns the step on only after a key answered here", async () => {
    server = await startServer();
    await expect(run(server, "enable-factor", {}, TAP)).rejects.toThrow(
      /No security key/,
    );
    await registerPasskey(server);
    webauthn.verifyAuthentication.mockResolvedValueOnce({ verified: false });
    expect(await run(server, "enable-factor", {}, TAP)).toEqual({
      ok: false,
      error: "The security key check failed",
    });
    expect(featureCoreMocks.enrollments.has("user-1:security-key")).toBe(false);
    expect(await run(server, "enable-factor", {}, TAP)).toEqual({ ok: true });
    expect(featureCoreMocks.enrollments.has("user-1:security-key")).toBe(true);
  });

  const ANSWER = { id: "cred-1", response: { transports: ["usb"] } };

  it("turns the step on with the first key, never without one", async () => {
    server = await startServer();
    const extra = { name: "Key", askAfterPassword: true };
    webauthn.verifyRegistration.mockResolvedValueOnce({ verified: false });
    expect(await run(server, "register", extra, ANSWER)).toMatchObject({
      ok: false,
    });
    expect((await server.request("GET", "/second-factor")).body).toEqual({
      enabled: false,
      keys: 0,
    });
    expect(await run(server, "register", extra, ANSWER)).toEqual({ ok: true });
    expect((await server.request("GET", "/second-factor")).body).toEqual({
      enabled: true,
      keys: 1,
    });
  });

  it("adds another key while the step is on after one tap each", async () => {
    server = await startServer();
    await registerPasskey(server);
    await turnOn(server);
    const add = () =>
      ceremony(server!, "register").options({
        userId: "user-1",
        origin: "https://termix.test",
        extra: { name: "Spare" },
      });
    await expect(add()).rejects.toThrow(/already have/);
    expect(await run(server, "another-key", {}, TAP)).toEqual({ ok: true });
    await expect(add()).resolves.toBeTruthy();
    await expect(add()).rejects.toThrow(/already have/);
  });

  it("turns the step off with a tap", async () => {
    server = await startServer();
    await registerPasskey(server);
    await turnOn(server);
    expect(await run(server, "disable-factor", {}, TAP)).toEqual({ ok: true });
    expect((await server.request("GET", "/second-factor")).body.enabled).toBe(
      false,
    );
  });
});
