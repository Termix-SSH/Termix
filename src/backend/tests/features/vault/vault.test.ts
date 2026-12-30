/**
 * The Vault plugin's tests, run against the built-in feature. Hosts with
 * the "vault" alias and the new "ssh-cert" type behave the same.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const certs = vi.hoisted(() => ({ applyCertificateAuth: vi.fn() }));
vi.mock("../../../hosts/ssh-certs.js", () => certs);
vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);

import { mayReachPrivateVault } from "../../../features/vault/provider.js";
import {
  AUTH_FAILED,
  HOST,
  PROFILE,
  SIGNED_CERT,
  VAULT_ADDR,
  createFakeVault,
  env,
  fakeSocket,
  startServer,
  type TestServer,
} from "./helpers.js";

let server: TestServer | null = null;

beforeEach(() => {
  certs.applyCertificateAuth.mockReset();
});

afterEach(async () => {
  await server?.close();
  server = null;
});

/** Creates a profile as user-1 and points host 7 at it. */
async function profileOnHost(options: { shared?: boolean } = {}) {
  const created = await server!.request("POST", "/profiles", {
    body: { ...PROFILE, shared: options.shared ?? false },
  });
  expect(created.status).toBe(201);
  await server!.mock.ctx.settings.setHost(7, "profileId", created.body.id);
  return created.body as { id: number };
}

async function startSignIn(userId = "user-1") {
  const socket = fakeSocket();
  await server!.provider("vault").startInteraction!({
    userId,
    hostId: 7,
    host: { name: "box", ip: HOST.ip, username: HOST.username },
    socket: socket.socket as never,
    requestOrigin: "https://termix.test",
    payload: {},
  });
  return socket;
}

describe("activate", () => {
  it("registers ssh-cert, the vault and stepca aliases, the sync entity and a public callback", async () => {
    server = await startServer();
    expect(server.providers.map((p) => p.type)).toEqual([
      "ssh-cert",
      "vault",
      "stepca",
    ]);
    expect(server.provider()).toMatchObject({
      type: "ssh-cert",
      needsUserInteraction: true,
      supportsBackground: false,
    });
    expect(server.provider().aliasOf).toBeUndefined();
    expect(server.provider("vault")).toMatchObject({
      aliasOf: "ssh-cert",
      interaction: "vault",
    });
    expect(server.provider("stepca")).toMatchObject({
      aliasOf: "ssh-cert",
      interaction: "stepca",
    });
    expect(server.mock.syncEntities).toEqual([
      expect.objectContaining({ type: "vaultProfiles", order: 20 }),
    ]);
    expect(server.mock.httpRouters[0]?.public).toEqual(["/oidc/callback"]);
  });
});

describe("profiles", () => {
  it("creates, lists, updates and deletes a profile", async () => {
    server = await startServer();
    const created = await server.request("POST", "/profiles", {
      body: { ...PROFILE, vaultNamespace: " team ", tags: ["a", "b"] },
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: "Prod",
      vaultAddr: VAULT_ADDR,
      vaultNamespace: "team",
      sshRole: "ops",
      tags: ["a", "b"],
      shared: false,
      owned: true,
    });

    const listed = await server.request("GET", "/profiles");
    expect(listed.body).toHaveLength(1);

    const updated = await server.request(
      "PUT",
      `/profiles/${created.body.id}`,
      { body: { name: "Staging", keyType: "ssh-rsa" } },
    );
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ name: "Staging", keyType: "ssh-rsa" });

    const deleted = await server.request(
      "DELETE",
      `/profiles/${created.body.id}`,
    );
    expect(deleted.status).toBe(200);
    expect((await server.request("GET", "/profiles")).body).toEqual([]);
  });

  it("drops cached certificates on delete", async () => {
    server = await startServer();
    const { id } = await profileOnHost();
    server.db.sqlite
      .prepare(
        "INSERT INTO p_vault_tokens (user_id, profile_id, ssh_cert, private_key, expires_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run("user-1", id, "c", "k", "2999-01-01T00:00:00.000Z");

    await server.request("DELETE", `/profiles/${id}`);

    expect(
      server.db.sqlite
        .prepare("SELECT COUNT(*) AS n FROM p_vault_tokens")
        .get(),
    ).toEqual({ n: 0 });
  });

  it("refuses a Vault address that is not an http or https URL", async () => {
    server = await startServer();
    for (const vaultAddr of ["file:///etc/passwd", "not a url"]) {
      const response = await server.request("POST", "/profiles", {
        body: { ...PROFILE, vaultAddr },
      });
      expect(response.status).toBe(400);
    }
  });

  it("refuses a blank name, a login in the address and a broken id", async () => {
    server = await startServer();
    const { body } = await server.request("POST", "/profiles", {
      body: PROFILE,
    });
    for (const [path, change] of [
      [`/profiles/${body.id}`, { name: "  " }],
      [`/profiles/${body.id}`, { vaultAddr: "" }],
      [`/profiles/${body.id}`, { sshRole: "" }],
      [`/profiles/${body.id}`, { vaultAddr: "https://me:pw@vault.internal" }],
      [`/profiles/${body.id}x`, { name: "ok" }],
    ] as const) {
      const answer = await server.request("PUT", path, { body: change });
      expect(answer.status).toBe(400);
      expect(answer.text).not.toContain("me:pw");
    }
    expect((await server.request("GET", "/profiles")).body[0]).toMatchObject({
      name: "Prod",
      vaultAddr: VAULT_ADDR,
      sshRole: "ops",
    });
  });

  it("drops cached certificates when the signer changes, not on a rename", async () => {
    server = await startServer();
    const { id } = await profileOnHost();
    server.db.sqlite
      .prepare(
        "INSERT INTO p_vault_tokens (user_id, profile_id, ssh_cert, private_key, expires_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run("user-1", id, "c", "k", "2999-01-01T00:00:00.000Z");
    const count = () =>
      server!.db.sqlite
        .prepare("SELECT COUNT(*) AS n FROM p_vault_tokens")
        .get();

    await server.request("PUT", `/profiles/${id}`, { body: { name: "New" } });
    expect(count()).toEqual({ n: 1 });
    await server.request("PUT", `/profiles/${id}`, {
      body: { sshRole: "other" },
    });
    expect(count()).toEqual({ n: 0 });
  });

  it("requires name, address and signer role", async () => {
    server = await startServer();
    const response = await server.request("POST", "/profiles", {
      body: { name: "x" },
    });
    expect(response.status).toBe(400);
  });

  it("defaults the signer to Vault and accepts OpenBao", async () => {
    server = await startServer();
    const plain = await server.request("POST", "/profiles", { body: PROFILE });
    expect(plain.body.provider).toBe("vault");

    const bao = await server.request("POST", "/profiles", {
      body: { ...PROFILE, provider: "openbao" },
    });
    expect(bao.status).toBe(201);
    expect(bao.body.provider).toBe("openbao");

    const switched = await server.request("PUT", `/profiles/${plain.body.id}`, {
      body: { provider: "openbao" },
    });
    expect(switched.body.provider).toBe("openbao");
  });

  it("refuses an unknown signer", async () => {
    server = await startServer();
    const created = await server.request("POST", "/profiles", {
      body: { ...PROFILE, provider: "infisical" },
    });
    expect(created.status).toBe(400);

    const ok = await server.request("POST", "/profiles", { body: PROFILE });
    const updated = await server.request("PUT", `/profiles/${ok.body.id}`, {
      body: { provider: "nope" },
    });
    expect(updated.status).toBe(400);
    const listed = await server.request("GET", "/profiles");
    expect(listed.body[0].provider).toBe("vault");
  });

  it("shows other users only shared profiles, and only the owner may change one", async () => {
    server = await startServer();
    const own = await server.request("POST", "/profiles", { body: PROFILE });
    const shared = await server.request("POST", "/profiles", {
      body: { ...PROFILE, name: "Shared", shared: true },
    });

    const seen = await server.request("GET", "/profiles", { user: "user-2" });
    expect(seen.body.map((p: { name: string }) => p.name)).toEqual(["Shared"]);
    expect(seen.body[0].owned).toBe(false);

    for (const id of [own.body.id, shared.body.id]) {
      const put = await server.request("PUT", `/profiles/${id}`, {
        user: "user-2",
        body: { name: "mine" },
      });
      expect(put.status).toBe(403);
      const del = await server.request("DELETE", `/profiles/${id}`, {
        user: "user-2",
      });
      expect(del.status).toBe(403);
    }
  });

  it("needs the share permission to share a profile", async () => {
    server = await startServer({ permissions: ["vault.use"] });
    const create = await server.request("POST", "/profiles", {
      body: { ...PROFILE, shared: true },
    });
    expect(create.status).toBe(403);

    const own = await server.request("POST", "/profiles", { body: PROFILE });
    expect(own.status).toBe(201);
    const share = await server.request("PUT", `/profiles/${own.body.id}`, {
      body: { shared: true },
    });
    expect(share.status).toBe(403);
    const unshare = await server.request("PUT", `/profiles/${own.body.id}`, {
      body: { shared: false },
    });
    expect(unshare.status).toBe(200);
  });

  it("refuses every profile route without the use permission", async () => {
    server = await startServer({ permissions: [] });
    for (const [method, path] of [
      ["GET", "/profiles"],
      ["POST", "/profiles"],
      ["PUT", "/profiles/1"],
      ["DELETE", "/profiles/1"],
    ]) {
      const response = await server.request(method, path, {
        body: method === "GET" ? undefined : PROFILE,
      });
      expect(response.status, `${method} ${path}`).toBe(403);
    }
  });

  it("answers 404 for a profile that does not exist", async () => {
    server = await startServer();
    expect(
      (await server.request("PUT", "/profiles/99", { body: {} })).status,
    ).toBe(404);
    expect((await server.request("DELETE", "/profiles/99")).status).toBe(404);
    expect((await server.request("DELETE", "/profiles/abc")).status).toBe(400);
  });
});

describe("signing a certificate", () => {
  it("runs the OIDC flow against Vault and stores the certificate sealed", async () => {
    const vault = createFakeVault();
    server = await startServer({ fetch: vault.fetch });
    const { id } = await profileOnHost();

    const socket = await startSignIn();
    expect(socket.sent).toEqual([
      expect.objectContaining({
        type: "vault_auth_url",
        hostId: 7,
        requestId: vault.state,
        url: expect.stringContaining("https://idp.test/authorize"),
      }),
    ]);
    const authUrlCall = vault.calls[0];
    expect(JSON.parse(String(authUrlCall.init?.body))).toMatchObject({
      role: "dev",
      redirect_uri: "https://termix.test/plugin-api/vault/oidc/callback",
    });
    expect(authUrlCall.init?.allowPrivateHosts).toEqual(["vault.internal"]);

    const callback = await server.request(
      "GET",
      `/oidc/callback?state=${vault.state}&code=abc`,
      { user: "" },
    );
    expect(callback.status).toBe(200);
    expect(callback.text).toContain("Signed in");
    expect(socket.sent.at(-1)).toMatchObject({
      type: "vault_completed",
      hostId: 7,
    });

    const signCall = vault.calls.find((call) => call.url.includes("/sign/"));
    expect(signCall?.url).toBe(`${VAULT_ADDR}/v1/ssh-client-signer/sign/ops`);
    expect(signCall?.init?.headers?.["X-Vault-Token"]).toBe("hvs.token");

    const row = server.db.sqlite
      .prepare("SELECT * FROM p_vault_tokens WHERE profile_id = ?")
      .get(id) as { ssh_cert: string; private_key: string };
    expect(row.ssh_cert).not.toBe(SIGNED_CERT);
    expect(await server.mock.ctx.secrets.unseal(row.ssh_cert)).toBe(
      SIGNED_CERT,
    );
    expect(await server.mock.ctx.secrets.unseal(row.private_key)).toContain(
      "OPENSSH PRIVATE KEY",
    );

    const outcome = await server.provider().prepare({} as never, HOST, env());
    expect(outcome).toEqual({ status: "ready" });
    expect(certs.applyCertificateAuth).toHaveBeenCalledWith(
      {},
      {},
      expect.objectContaining({ certificate: SIGNED_CERT }),
      "root",
    );
  });

  it("signs with an OpenBao profile over the same API", async () => {
    const vault = createFakeVault();
    server = await startServer({ fetch: vault.fetch });
    const created = await server.request("POST", "/profiles", {
      body: { ...PROFILE, provider: "openbao" },
    });
    await server.mock.ctx.settings.setHost(7, "profileId", created.body.id);

    const socket = await startSignIn();
    expect(socket.sent[0]).toMatchObject({
      type: "vault_auth_url",
      provider: "openbao",
    });
    const callback = await server.request(
      "GET",
      `/oidc/callback?state=${vault.state}&code=abc`,
      { user: "" },
    );
    expect(callback.status).toBe(200);
    expect(socket.sent.at(-1)).toMatchObject({ type: "vault_completed" });
  });

  it("names OpenBao when OpenBao refuses to sign", async () => {
    const vault = createFakeVault({ signStatus: 403 });
    server = await startServer({ fetch: vault.fetch });
    const created = await server.request("POST", "/profiles", {
      body: { ...PROFILE, provider: "openbao" },
    });
    await server.mock.ctx.settings.setHost(7, "profileId", created.body.id);
    const socket = await startSignIn();
    await server.request("GET", `/oidc/callback?state=${vault.state}&code=abc`);
    expect(socket.sent.at(-1)).toMatchObject({
      type: "vault_error",
      error: expect.stringMatching(/^OpenBao request failed \(403\)/),
    });
  });

  it("answers a second use of the same callback with an error", async () => {
    const vault = createFakeVault();
    server = await startServer({ fetch: vault.fetch });
    await profileOnHost();
    await startSignIn();
    const path = `/oidc/callback?state=${vault.state}&code=abc`;
    expect((await server.request("GET", path)).status).toBe(200);
    expect((await server.request("GET", path)).status).toBe(400);
  });

  it("reports Vault refusing to sign", async () => {
    const vault = createFakeVault({ signStatus: 403 });
    server = await startServer({ fetch: vault.fetch });
    await profileOnHost();
    const socket = await startSignIn();
    const callback = await server.request(
      "GET",
      `/oidc/callback?state=${vault.state}&code=abc`,
    );
    expect(callback.status).toBe(400);
    expect(socket.sent.at(-1)).toMatchObject({
      type: "vault_error",
      error: expect.stringContaining("permission denied"),
    });
  });

  it("passes an identity provider error through", async () => {
    server = await startServer();
    const callback = await server.request(
      "GET",
      "/oidc/callback?error=access_denied",
    );
    expect(callback.status).toBe(400);
    expect(callback.text).toContain("access_denied");
  });

  it("lets a pending sign-in be cancelled", async () => {
    const vault = createFakeVault();
    server = await startServer({ fetch: vault.fetch });
    await profileOnHost();
    await startSignIn();
    await server.provider("vault").cancelInteraction!({
      userId: "user-1",
      hostId: 7,
    });
    const callback = await server.request(
      "GET",
      `/oidc/callback?state=${vault.state}&code=abc`,
    );
    expect(callback.status).toBe(400);
  });

  it("refuses to start without a profile on the host", async () => {
    server = await startServer();
    await expect(startSignIn()).rejects.toThrow(/No SSH certificate profile/);
  });
});

describe("the ssh-cert provider", () => {
  it("fails without a profile on the host", async () => {
    server = await startServer();
    expect(
      await server.provider().prepare({} as never, HOST, env()),
    ).toMatchObject({
      status: "error",
      message: "Host has no SSH certificate profile configured",
    });
  });

  it("ignores another user's private profile on a host", async () => {
    server = await startServer();
    await profileOnHost();
    const host = { ...HOST, userId: "user-2" };
    expect(
      await server.provider().prepare({} as never, host, env()),
    ).toMatchObject({
      status: "error",
      message: "Host has no SSH certificate profile configured",
    });
  });

  it("allows a shared profile on another user's host", async () => {
    server = await startServer();
    await profileOnHost({ shared: true });
    const host = { ...HOST, userId: "user-2" };
    expect(
      (await server.provider().prepare({} as never, host, env())).status,
    ).toBe("interaction-required");
  });

  it("asks for a sign-in without a certificate", async () => {
    server = await startServer();
    await profileOnHost();
    expect(await server.provider().prepare({} as never, HOST, env())).toEqual({
      status: "interaction-required",
      interaction: "vault",
      message: expect.any(String),
      flag: "requiresVaultAuth",
    });
  });

  it("uses a profile another user shared with the host's owner", async () => {
    server = await startServer();
    const shared = await server.request("POST", "/profiles", {
      user: "user-2",
      body: { ...PROFILE, shared: true },
    });
    await server.mock.ctx.settings.setHost(7, "profileId", shared.body.id);
    expect(
      (await server.provider().prepare({} as never, HOST, env())).status,
    ).toBe("interaction-required");
  });

  it("drops a certificate 2.8 cached with the user's data key", async () => {
    server = await startServer();
    const { id } = await profileOnHost();
    server.db.sqlite
      .prepare(
        "INSERT INTO p_vault_tokens (user_id, profile_id, ssh_cert, private_key, expires_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        "user-1",
        id,
        "v1:dek-cipher",
        "v1:dek-cipher",
        "2999-01-01T00:00:00.000Z",
      );

    const outcome = await server.provider().prepare({} as never, HOST, env());
    expect(outcome.status).toBe("interaction-required");
    expect(
      server.db.sqlite
        .prepare("SELECT COUNT(*) AS n FROM p_vault_tokens")
        .get(),
    ).toEqual({ n: 0 });
  });

  it("forgets an expired certificate", async () => {
    server = await startServer();
    const { id } = await profileOnHost();
    const seal = server.mock.ctx.secrets.seal;
    server.db.sqlite
      .prepare(
        "INSERT INTO p_vault_tokens (user_id, profile_id, ssh_cert, private_key, expires_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        "user-1",
        id,
        await seal("c"),
        await seal("k"),
        "2000-01-01T00:00:00.000Z",
      );
    expect(
      (await server.provider().prepare({} as never, HOST, env())).status,
    ).toBe("interaction-required");
    expect(
      server.db.sqlite
        .prepare("SELECT COUNT(*) AS n FROM p_vault_tokens")
        .get(),
    ).toEqual({ n: 0 });
  });

  it("drops a cached certificate the host rejects and asks for one new sign-in", async () => {
    server = await startServer();
    const { id } = await profileOnHost();
    const seal = server.mock.ctx.secrets.seal;
    server.db.sqlite
      .prepare(
        "INSERT INTO p_vault_tokens (user_id, profile_id, ssh_cert, private_key, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(
        "user-1",
        id,
        await seal(SIGNED_CERT),
        await seal("k"),
        "2020-01-01T00:00:00.000Z",
        "2999-01-01T00:00:00.000Z",
      );
    expect(await server.provider().prepare({} as never, HOST, env())).toEqual({
      status: "ready",
    });

    const outcome = server.provider().onAuthFailed!(HOST, env(), AUTH_FAILED);
    expect(outcome).toMatchObject({
      status: "interaction-required",
      interaction: "vault",
    });
    await vi.waitFor(() =>
      expect(
        server!.db.sqlite
          .prepare("SELECT COUNT(*) AS n FROM p_vault_tokens")
          .get(),
      ).toEqual({ n: 0 }),
    );
  });

  it("gives up instead of looping when the host rejects a new certificate", async () => {
    const vault = createFakeVault();
    server = await startServer({ fetch: vault.fetch });
    await profileOnHost();
    await startSignIn();
    await server.request("GET", `/oidc/callback?state=${vault.state}&code=abc`);
    expect(
      (await server.provider().prepare({} as never, HOST, env())).status,
    ).toBe("ready");

    const outcome = server.provider().onAuthFailed!(HOST, env(), AUTH_FAILED);
    expect(outcome).toMatchObject({
      status: "error",
      message: expect.stringContaining("trusts the CA"),
    });
    await vi.waitFor(() =>
      expect(
        server!.db.sqlite
          .prepare("SELECT COUNT(*) AS n FROM p_vault_tokens")
          .get(),
      ).toEqual({ n: 0 }),
    );
    // The next connect asks for a sign-in again.
    expect(
      (await server.provider().prepare({} as never, HOST, env())).status,
    ).toBe("interaction-required");
  });

  it("ignores other auth failures", async () => {
    server = await startServer();
    expect(
      server.provider().onAuthFailed!(HOST, env(), {
        ...AUTH_FAILED,
        error: new Error("connection reset"),
      }),
    ).toBeUndefined();
  });

  it("connects a host that still says vault the same way", async () => {
    server = await startServer();
    await profileOnHost();
    const host = { ...HOST, authType: "vault" };
    expect(
      await server.provider("vault").prepare({} as never, host, env()),
    ).toEqual({
      status: "interaction-required",
      interaction: "vault",
      message: expect.any(String),
      flag: "requiresVaultAuth",
    });
  });
});

describe("mayReachPrivateVault", () => {
  function fakeCtx(canShare: boolean, privateHosts = "") {
    return {
      rbac: { hasFor: async () => canShare },
      settings: { getAll: async () => ({ privateHosts }) },
    } as never;
  }
  const personal = {
    userId: "user-2",
    shared: false,
    vaultAddr: "http://10.0.0.5:8200",
  };

  it("refuses a personal profile from someone who cannot share", async () => {
    expect(await mayReachPrivateVault(fakeCtx(false), personal)).toBe(false);
  });

  it("allows shared profiles, sharers and allowlisted hosts", async () => {
    expect(
      await mayReachPrivateVault(fakeCtx(false), { ...personal, shared: true }),
    ).toBe(true);
    expect(await mayReachPrivateVault(fakeCtx(true), personal)).toBe(true);
    expect(
      await mayReachPrivateVault(
        fakeCtx(false, "vault.lan,\n10.0.0.5"),
        personal,
      ),
    ).toBe(true);
  });
});

describe("a sign-in that ends early", () => {
  const signIn = async () => {
    const vault = createFakeVault();
    server = await startServer({ fetch: vault.fetch });
    await profileOnHost();
    return vault;
  };

  it("tells the terminal when the provider refused", async () => {
    const vault = await signIn();
    const socket = await startSignIn();
    const page = await server!.request(
      "GET",
      `/oidc/callback?state=${vault.state}&error=access_denied`,
    );
    expect(page.status).toBe(400);
    expect(socket.sent.at(-1)).toMatchObject({
      type: "vault_error",
      requestId: vault.state,
      error: "Sign-in returned: access_denied",
    });
  });

  it("tells the terminal when nobody signed in for five minutes", async () => {
    const vault = await signIn();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const socket = await startSignIn();
      vi.advanceTimersByTime(5 * 60 * 1000);
      expect(socket.sent.at(-1)).toEqual({
        type: "vault_timeout",
        requestId: vault.state,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps no sign-in for a terminal that closed while Vault answered", async () => {
    const vault = await signIn();
    const socket = fakeSocket();
    await server!.provider("vault").startInteraction!({
      userId: "user-1",
      hostId: 7,
      host: { name: "box", ip: HOST.ip, username: HOST.username },
      socket: {
        ...socket.socket,
        on: (_event: "close", listener: () => void) => listener(),
      } as never,
      requestOrigin: "https://termix.test",
      payload: {},
    });
    expect(socket.sent).toEqual([]);
    const page = await server!.request(
      "GET",
      `/oidc/callback?state=${vault.state}&code=c`,
    );
    expect(page.text).toContain("no longer active");
  });
});

describe("what the routes answer", () => {
  it("never holds a token, a key or a certificate", async () => {
    const vault = createFakeVault();
    server = await startServer({ fetch: vault.fetch });
    const { id } = await profileOnHost({ shared: true });
    const socket = await startSignIn();
    const answers = [
      await server.request(
        "GET",
        `/oidc/callback?state=${vault.state}&code=the-code`,
      ),
      await server.request("GET", "/profiles"),
      await server.request("GET", "/profiles", { user: "user-2" }),
      await server.request("PUT", `/profiles/${id}`, { body: { name: "n" } }),
      await server.request("DELETE", `/profiles/${id}`),
    ];
    expect(socket.sent.at(-1)).toMatchObject({ type: "vault_completed" });
    const said = answers.map((answer) => answer.text).join("\n");
    for (const secret of [
      "hvs.token",
      SIGNED_CERT,
      "PRIVATE KEY",
      "the-code",
    ]) {
      expect(said).not.toContain(secret);
      expect(JSON.stringify(socket.sent)).not.toContain(secret);
    }
  });
});
