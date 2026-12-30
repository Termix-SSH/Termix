import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LEGACY_DDL,
  OIDC_CONFIG,
  installIdp,
  startServer,
  type TestServer,
} from "./helpers.js";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** A 2.8 database: one OIDC provider and one LDAP directory in one table. */
function legacyRows(
  sqlite: Parameters<
    NonNullable<Parameters<typeof startServer>[0]>["before"]
  >[0],
) {
  sqlite.exec(LEGACY_DDL);
  const insert = sqlite.prepare(
    "INSERT INTO sso_providers (id, name, type, enabled, config, created_at) VALUES (?, ?, ?, ?, ?, '2026-05-01 10:00:00')",
  );
  insert.run(3, "Keycloak", "oidc", 1, JSON.stringify(OIDC_CONFIG));
  insert.run(4, "Corp LDAP", "ldap", 1, '{"host":"ldap.example"}');
}

async function startLegacy(options: Parameters<typeof startServer>[0] = {}) {
  server = await startServer({ before: legacyRows, ...options });
  return server;
}

const bindingCookies = new WeakMap<TestServer, string>();

/** Runs /start and returns the state the provider would echo back. */
async function beginLogin(s: TestServer, query = "provider=3") {
  const started = await s.request("GET", `/start?${query}`, {
    headers: { referer: "https://termix.test/login" },
  });
  expect(started.status).toBe(302);
  const cookie = started.setCookie.find((c) =>
    c.startsWith("tmxp_sso_binding="),
  );
  if (cookie) bindingCookies.set(s, cookie.split(";")[0]);
  return new URL(started.location!);
}

/** The provider's callback, from the browser that started the login. */
function finish(
  s: TestServer,
  method: string,
  path: string,
  options: Parameters<TestServer["request"]>[2] = {},
) {
  const cookie = bindingCookies.get(s);
  return s.request(method, path, {
    ...options,
    headers: { ...(cookie ? { cookie } : {}), ...options.headers },
  });
}

describe("adopting sso_providers", () => {
  it("keeps every provider and marks the old ones for the 2.8 redirect URI", async () => {
    const s = await startLegacy();
    const rows = s.db.sqlite
      .prepare(
        "SELECT id, type, legacy_callback FROM p_sso_providers ORDER BY id",
      )
      .all();
    expect(rows).toEqual([
      { id: 3, type: "oidc", legacy_callback: 1 },
      { id: 4, type: "ldap", legacy_callback: 1 },
    ]);

    const listed = await s.request("GET", "/providers");
    expect(listed.status).toBe(200);
    // LDAP rows are the ldap plugin's; they are not listed here.
    expect(listed.body.providers).toHaveLength(1);
    expect(listed.body.providers[0]).toMatchObject({
      id: 3,
      name: "Keycloak",
      legacyCallback: true,
      hasClientSecret: true,
      redirectUri: "https://termix.test/users/oidc/callback",
    });
    expect(listed.body.providers[0].config.client_secret).toBeUndefined();
    expect(listed.body.newRedirectUri).toBe(
      "https://termix.test/plugin-api/sso/callback",
    );
  });

  it("keeps the new redirect URI for providers made after 2.9", async () => {
    server = await startServer({
      before: (sqlite) => {
        sqlite.exec(LEGACY_DDL);
        sqlite
          .prepare(
            "INSERT INTO sso_providers (id, name, type, config, created_at) VALUES (1, 'New', 'oidc', ?, '2026-10-05T10:00:00.000Z')",
          )
          .run(JSON.stringify(OIDC_CONFIG));
      },
    });
    const listed = await server.request("GET", "/providers");
    expect(listed.body.providers[0]).toMatchObject({
      legacyCallback: false,
      redirectUri: "https://termix.test/plugin-api/sso/callback",
    });
  });

  it("creates a fresh table on a new install", async () => {
    server = await startServer();
    const created = await server.request("POST", "/providers", {
      body: { name: "Keycloak", type: "oidc", config: OIDC_CONFIG },
    });
    expect(created.status).toBe(201);
    expect(
      (await server.request("POST", `/providers/${created.body.id}/test`)).body,
    ).toEqual({ ok: true });
    expect(created.body).toMatchObject({
      legacyCallback: false,
      redirectUri: "https://termix.test/plugin-api/sso/callback",
    });
    const stored = server.db.sqlite
      .prepare("SELECT config FROM p_sso_providers")
      .get() as { config: string };
    expect(JSON.parse(stored.config).client_secret).toMatch(/^sealed:/);
  });

  it("reads secrets 2.8 stored base64 encoded", async () => {
    server = await startServer({
      before: (sqlite) => {
        sqlite.exec(LEGACY_DDL);
        sqlite
          .prepare(
            "INSERT INTO sso_providers (id, name, type, config) VALUES (1, 'Old', 'oidc', ?)",
          )
          .run(
            JSON.stringify({
              ...OIDC_CONFIG,
              client_secret: `encoded:${Buffer.from("old-secret").toString("base64")}`,
            }),
          );
      },
    });
    const idp = await installIdp();
    idp.claims = { sub: "sub-1" };
    const url = await beginLogin(server, "provider=1");
    idp.claims.nonce = url.searchParams.get("nonce");
    await finish(
      server,
      "GET",
      `/callback?code=c&state=${url.searchParams.get("state")}`,
    );
    expect(idp.tokenRequests[0].get("client_secret")).toBe("old-secret");
  });
});

describe("provider admin routes", () => {
  it("need sso.manage", async () => {
    const s = await startLegacy({ permissions: [] });
    for (const [method, path] of [
      ["GET", "/providers"],
      ["POST", "/providers"],
      ["POST", "/providers/3/test"],
      ["PUT", "/providers/3"],
      ["DELETE", "/providers/3"],
    ]) {
      expect((await s.request(method, path, { body: {} })).status).toBe(403);
    }
    // The public routes stay reachable.
    expect((await s.request("GET", "/config")).status).toBe(200);
  });

  it("keeps a secret that is not sent again and can leave the old redirect URI", async () => {
    const s = await startLegacy();
    const updated = await s.request("PUT", "/providers/3", {
      body: { legacyCallback: false, config: { client_secret: "" } },
    });
    expect(updated.body).toMatchObject({
      legacyCallback: false,
      hasClientSecret: true,
      redirectUri: "https://termix.test/plugin-api/sso/callback",
    });
  });

  it("asks for the secret again when the token address moves to another server", async () => {
    const s = await startLegacy();
    const save = (config: Record<string, string>) =>
      s.request("PUT", "/providers/3", { body: { config } });
    const moved = { token_url: "https://elsewhere.example/token" };
    expect((await save(moved)).status).toBe(400);
    expect((await save({ ...moved, client_secret: "new" })).status).toBe(200);
    // Another path on the same server is fine.
    expect(
      (await save({ token_url: "https://elsewhere.example/oauth/token" }))
        .status,
    ).toBe(200);
  });

  it("validates a new provider", async () => {
    const s = await startLegacy();
    const missing = await s.request("POST", "/providers", {
      body: { name: "X", type: "oidc", config: { client_id: "a" } },
    });
    expect(missing.status).toBe(400);
    const userinfo = await s.request("POST", "/providers", {
      body: {
        name: "X",
        type: "oidc",
        config: { ...OIDC_CONFIG, issuer_url: "https://idp.example/userinfo" },
      },
    });
    expect(userinfo.status).toBe(400);
    const script = await s.request("POST", "/providers", {
      body: {
        name: "X",
        type: "oidc",
        config: { ...OIDC_CONFIG, authorization_url: "javascript:alert(1)" },
      },
    });
    expect(script.status).toBe(400);
    const ldap = await s.request("POST", "/providers", {
      body: { name: "X", type: "ldap", config: {} },
    });
    expect(ldap.status).toBe(400);
  });

  it("will not delete a provider people still sign in with", async () => {
    const s = await startLegacy({ linkedUsers: { "3": 2 } });
    expect((await s.request("DELETE", "/providers/3")).status).toBe(409);
  });
});

describe("the login method", () => {
  it("offers one button per enabled provider", async () => {
    const s = await startLegacy();
    const method = s.mock.auth.loginMethods[0];
    expect(method).toMatchObject({
      id: "oidc",
      kind: "redirect",
      external: true,
    });
    expect(await method.describe!()).toEqual([
      { id: "3", label: "Keycloak", type: "oidc", enabled: true },
    ]);
  });

  it("marks the first provider to start on its own with silent sign-in on", async () => {
    const s = await startLegacy({ settings: { silentLoginDefault: true } });
    expect(await s.mock.auth.loginMethods[0].describe!()).toEqual([
      {
        id: "3",
        label: "Keycloak",
        type: "oidc",
        enabled: true,
        autoStart: true,
      },
    ]);
  });

  it("lets OIDC_SILENT_LOGIN_DEFAULT override the setting", async () => {
    const s = await startLegacy({ settings: { silentLoginDefault: true } });
    vi.stubEnv("OIDC_SILENT_LOGIN_DEFAULT", "false");
    const [instance] = await s.mock.auth.loginMethods[0].describe!();
    expect(instance.autoStart).toBeUndefined();
    vi.stubEnv("OIDC_SILENT_LOGIN_DEFAULT", "true");
    s.mock.settings.clear();
    expect((await s.mock.auth.loginMethods[0].describe!())[0].autoStart).toBe(
      true,
    );
  });

  it("falls back to the provider configured through the environment", async () => {
    server = await startServer();
    vi.stubEnv("OIDC_CLIENT_ID", "env-client");
    vi.stubEnv("OIDC_CLIENT_SECRET", "env-secret");
    vi.stubEnv("OIDC_ISSUER_URL", "https://idp.example");
    vi.stubEnv("OIDC_AUTHORIZATION_URL", "https://idp.example/authorize");
    vi.stubEnv("OIDC_TOKEN_URL", "https://idp.example/token");
    expect(await server.mock.auth.loginMethods[0].describe!()).toEqual([
      { id: "0", label: "SSO", type: "oidc", enabled: true },
    ]);
    const url = await beginLogin(server, "provider=0");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://termix.test/users/oidc/callback",
    );
    vi.stubEnv("OIDC_LEGACY_CALLBACK", "false");
    const next = await beginLogin(server, "provider=0");
    expect(next.searchParams.get("redirect_uri")).toBe(
      "https://termix.test/plugin-api/sso/callback",
    );
  });

  it("starts with PKCE and the redirect URI the provider was set up with", async () => {
    const s = await startLegacy();
    const url = await beginLogin(s);
    expect(url.origin + url.pathname).toBe("https://idp.example/authorize");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://termix.test/users/oidc/callback",
    );
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBeTruthy();
    expect([...s.mock.kv.keys()]).toEqual([
      `state:${url.searchParams.get("state")}`,
    ]);
  });

  it("binds the login on the path the old callback redirects to", async () => {
    const s = await startLegacy();
    const started = await s.request("GET", "/start?provider=3", {
      headers: { referer: "https://termix.test/login" },
    });
    const cookie = started.setCookie.find((c) =>
      c.startsWith("tmxp_sso_binding="),
    );
    expect(cookie).toContain("Path=/plugin-api/sso/callback");
  });

  it("answers 404 for a provider that does not exist", async () => {
    const s = await startLegacy();
    expect((await s.request("GET", "/start?provider=99")).status).toBe(404);
    // An LDAP row is not an SSO provider.
    expect((await s.request("GET", "/start?provider=4")).status).toBe(404);
  });
});

describe("the SSO switch", () => {
  it("turns off when the plugin was off and had a provider", async () => {
    const s = await startLegacy({ pluginWasOff: true });
    expect(s.mock.settings.get("admin::enabled")).toBe(false);
    expect(await s.mock.auth.loginMethods[0].describe!()).toEqual([]);
    const started = await s.request("GET", "/start?provider=3");
    expect(started.status).toBe(404);
  });

  it("stays on when the plugin was off with nothing set up", async () => {
    server = await startServer({ pluginWasOff: true });
    expect(server.mock.settings.get("admin::enabled")).toBeUndefined();
  });

  it("turns off when the plugin was off but the environment has a provider", async () => {
    vi.stubEnv("OIDC_CLIENT_ID", "env-client");
    vi.stubEnv("OIDC_CLIENT_SECRET", "env-secret");
    vi.stubEnv("OIDC_ISSUER_URL", "https://idp.example");
    vi.stubEnv("OIDC_AUTHORIZATION_URL", "https://idp.example/authorize");
    vi.stubEnv("OIDC_TOKEN_URL", "https://idp.example/token");
    server = await startServer({ pluginWasOff: true });
    expect(await server.mock.auth.loginMethods[0].describe!()).toEqual([]);
  });

  it("keeps working for a plugin that was on", async () => {
    const s = await startLegacy();
    expect(s.mock.settings.get("admin::enabled")).toBeUndefined();
    expect(await s.mock.auth.loginMethods[0].describe!()).toHaveLength(1);
  });

  it("still lets the admin manage providers while it is off", async () => {
    const s = await startLegacy({ settings: { enabled: false } });
    const listed = await s.request("GET", "/providers");
    expect(listed.status).toBe(200);
    expect(listed.body.providers ?? listed.body).toBeTruthy();
  });
});

describe("webReturnTo", () => {
  it("only returns to this server", async () => {
    const { webReturnTo } =
      await import("../../../features/sso/browser-binding.js");
    const base = "https://termix.test/app";
    expect(webReturnTo("https://termix.test/app/login", base)).toBe(
      "https://termix.test/app/",
    );
    expect(webReturnTo("http://termix.test/login", base)).toBe(
      "http://termix.test/app/",
    );
    expect(webReturnTo("https://evil.example/", base)).toBe(
      "https://termix.test/app/",
    );
    expect(webReturnTo("javascript:alert(1)", base)).toBe(
      "https://termix.test/app/",
    );
    expect(webReturnTo("", "https://termix.test")).toBe("https://termix.test/");
  });
});

describe("the callback", () => {
  it("uses the login name when the username claim is missing", async () => {
    const saved = OIDC_CONFIG.name_path;
    OIDC_CONFIG.name_path = "nickname";
    try {
      const s = await startLegacy();
      const idp = await installIdp();
      const url = await beginLogin(s);
      idp.claims = {
        sub: "sub-2",
        name: "Alice Example",
        preferred_username: "alice",
        nonce: url.searchParams.get("nonce"),
      };
      const callback = await finish(
        s,
        "GET",
        `/callback?code=abc&state=${url.searchParams.get("state")}`,
      );
      expect(callback.body.identity).toMatchObject({ name: "alice" });
    } finally {
      OIDC_CONFIG.name_path = saved;
    }
  });

  it("verifies the id token and hands core the identity", async () => {
    const s = await startLegacy();
    const idp = await installIdp();
    const url = await beginLogin(s);
    idp.claims = {
      sub: "sub-1",
      sid: "sid-1",
      name: "Alice",
      nonce: url.searchParams.get("nonce"),
      groups: ["termix-admins", "ops-team"],
    };

    const callback = await finish(
      s,
      "GET",
      `/callback?code=abc&state=${url.searchParams.get("state")}`,
    );
    expect(callback.status).toBe(200);
    expect(callback.body.identity).toMatchObject({
      kind: "external",
      provider: "3",
      subject: "sub-1",
      name: "Alice",
      email: "alice@example.com",
      isAdmin: true,
      roles: { desired: ["ops"], managed: ["ops"] },
      logoutClaims: { providerId: 3, sub: "sub-1", sid: "sid-1" },
      legacy: { identifier: "sub-1", providerRowId: 3 },
      returnTo: "https://termix.test/",
    });

    const token = idp.tokenRequests[0];
    expect(token.get("redirect_uri")).toBe(
      "https://termix.test/users/oidc/callback",
    );
    expect(token.get("code_verifier")).toBeTruthy();
    // The state is used up.
    expect(s.mock.kv.size).toBe(0);
  });

  it("accepts the provider's answer as a form post", async () => {
    const s = await startLegacy();
    const idp = await installIdp();
    const url = await beginLogin(s);
    idp.claims = { sub: "sub-1", nonce: url.searchParams.get("nonce") };
    const callback = await finish(s, "POST", "/callback", {
      form: { code: "abc", state: url.searchParams.get("state")! },
    });
    expect(callback.body.identity.subject).toBe("sub-1");
  });

  it("sends the user back with an error on a nonce mismatch", async () => {
    const s = await startLegacy();
    const idp = await installIdp();
    const url = await beginLogin(s);
    idp.claims = { sub: "sub-1", nonce: "someone-elses" };
    const callback = await finish(
      s,
      "GET",
      `/callback?code=abc&state=${url.searchParams.get("state")}`,
    );
    expect(callback.status).toBe(302);
    expect(callback.location).toMatch(/^https:\/\/termix\.test\/\?error=/);
    expect(s.mock.auth.completedLogins).toHaveLength(0);
  });

  it("refuses userinfo for a different subject than the id token", async () => {
    const s = await startLegacy();
    const idp = await installIdp();
    const url = await beginLogin(s);
    idp.claims = { sub: "sub-1", nonce: url.searchParams.get("nonce") };
    idp.routes.set("https://idp.example/userinfo", () =>
      Response.json({ sub: "someone-else", email: "eve@example.com" }),
    );
    const callback = await finish(
      s,
      "GET",
      `/callback?code=abc&state=${url.searchParams.get("state")}`,
    );
    expect(callback.status).toBe(302);
    expect(callback.location).toMatch(/\?error=/);
    expect(s.mock.auth.completedLogins).toHaveLength(0);
  });

  it("refuses a callback from a browser that did not start the login", async () => {
    const s = await startLegacy();
    const idp = await installIdp();
    const url = await beginLogin(s);
    idp.claims = { sub: "sub-1", nonce: url.searchParams.get("nonce") };
    const state = url.searchParams.get("state");
    const elsewhere = await s.request(
      "GET",
      `/callback?code=abc&state=${state}`,
      { headers: { cookie: "tmxp_sso_binding=someone-else" } },
    );
    expect(elsewhere.status).toBe(302);
    expect(elsewhere.location).toMatch(/\?error=/);
    expect(s.mock.auth.completedLogins).toHaveLength(0);
  });

  it("does not bind app logins, which finish in the system browser", async () => {
    const s = await startLegacy();
    const idp = await installIdp();
    const started = await s.request(
      "GET",
      "/start?provider=3&appCallbackUrl=termix-mobile://callback",
    );
    expect(started.setCookie).toHaveLength(0);
    const url = new URL(started.location!);
    idp.claims = { sub: "sub-1", nonce: url.searchParams.get("nonce") };
    const callback = await s.request(
      "GET",
      `/callback?code=abc&state=${url.searchParams.get("state")}`,
    );
    expect(callback.body.identity.returnTo).toBe("termix-mobile://callback");
  });

  it("refuses an unknown or replayed state", async () => {
    const s = await startLegacy();
    const idp = await installIdp();
    const url = await beginLogin(s);
    idp.claims = { sub: "sub-1", nonce: url.searchParams.get("nonce") };
    const state = url.searchParams.get("state");
    expect(
      (await finish(s, "GET", `/callback?code=a&state=${state}`)).status,
    ).toBe(200);
    for (const given of [state, "nope"]) {
      const again = await finish(s, "GET", `/callback?code=a&state=${given}`);
      expect(again.status).toBe(302);
      expect(again.location).toMatch(/^https:\/\/termix\.test\/\?error=/);
    }
    expect(s.mock.auth.completedLogins).toHaveLength(1);
  });

  it("goes back to the login page when the provider says no", async () => {
    const s = await startLegacy();
    await installIdp();
    const state = (await beginLogin(s)).searchParams.get("state");
    const path = `/callback?error=access_denied&state=${state}`;
    const refused = await finish(s, "GET", path);
    expect(refused.status).toBe(302);
    expect(refused.location).toMatch(/^https:\/\/termix\.test\/\?error=/);
    expect(s.mock.auth.completedLogins).toHaveLength(0);
    // The login is over: its state can't be used for an answer any more.
    const later = await finish(s, "GET", `/callback?code=a&state=${state}`);
    expect(later.status).toBe(302);
    expect(s.mock.auth.completedLogins).toHaveLength(0);
  });

  it("signs GitHub users in by their numeric id", async () => {
    server = await startServer();
    const created = await server.request("POST", "/providers", {
      body: {
        name: "GitHub",
        type: "github",
        config: { client_id: "gh", client_secret: "gh-secret" },
      },
    });
    const idp = await installIdp();
    idp.routes.set("https://github.com/login/oauth/access_token", () =>
      Response.json({ access_token: "gh-token" }),
    );
    idp.routes.set("https://api.github.com/user", () =>
      Response.json({ id: 42, login: "octo" }),
    );
    idp.routes.set("https://api.github.com/user/emails", () =>
      Response.json([
        { email: "octo@example.com", primary: true, verified: true },
      ]),
    );
    const url = await beginLogin(server, `provider=${created.body.id}`);
    const callback = await finish(
      server,
      "GET",
      `/callback?code=abc&state=${url.searchParams.get("state")}`,
    );
    const exchange = vi
      .mocked(fetch)
      .mock.calls.find(
        ([url]) =>
          String(url) === "https://github.com/login/oauth/access_token",
      );
    const token = new URLSearchParams(String(exchange?.[1]?.body));
    const verifier = token.get("code_verifier");
    expect(verifier).toBeTruthy();
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(createHash("sha256").update(verifier!).digest("base64url")).toBe(
      url.searchParams.get("code_challenge"),
    );
    expect(callback.body.identity).toMatchObject({
      provider: String(created.body.id),
      subject: "42",
      name: "octo",
      email: "octo@example.com",
      legacy: { identifier: `github:${created.body.id}:42` },
    });
  });
});

describe("back-channel logout", () => {
  const event = {
    "http://schemas.openid.net/event/backchannel-logout": {},
  };

  it("ends the sessions from that provider login, once per token", async () => {
    const s = await startLegacy();
    const idp = await installIdp();
    const token = await idp.sign({ sid: "sid-1", jti: "j1", events: event });

    const first = await s.request("POST", "/backchannel-logout", {
      form: { logout_token: token },
    });
    expect(first.status).toBe(200);
    expect(s.mock.auth.revokedSessions).toEqual([
      { providerId: 3, sub: null, sid: "sid-1" },
    ]);

    const replay = await s.request("POST", "/backchannel-logout", {
      form: { logout_token: token },
    });
    expect(replay.status).toBe(200);
    expect(s.mock.auth.revokedSessions).toHaveLength(1);
  });

  it("refuses a token that is missing, unsigned or from an unknown issuer", async () => {
    const s = await startLegacy();
    const idp = await installIdp();
    expect(
      (await s.request("POST", "/backchannel-logout", { form: {} })).status,
    ).toBe(400);
    const withNonce = await idp.sign({
      sid: "s",
      jti: "j2",
      nonce: "n",
      events: event,
    });
    expect(
      (
        await s.request("POST", "/backchannel-logout", {
          form: { logout_token: withNonce },
        })
      ).status,
    ).toBe(400);
    const header = Buffer.from('{"alg":"none"}').toString("base64url");
    const body = Buffer.from('{"iss":"https://elsewhere.example"}').toString(
      "base64url",
    );
    expect(
      (
        await s.request("POST", "/backchannel-logout", {
          form: { logout_token: `${header}.${body}.x` },
        })
      ).status,
    ).toBe(400);
    expect(s.mock.auth.revokedSessions).toHaveLength(0);
  });
});
