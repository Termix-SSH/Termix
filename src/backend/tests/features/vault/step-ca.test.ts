/**
 * The Step CA plugin's tests, run against a step-ca profile of the built-in
 * feature. The "stepca" alias keeps the plugin's terminal messages.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const certs = vi.hoisted(() => ({ applyCertificateAuth: vi.fn() }));
vi.mock("../../../hosts/ssh-certs.js", () => certs);
vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);

import { unsealForPlugin } from "../../../plugins/plugin-seal.js";
import { stepCaPrivateHosts } from "../../../features/vault/provider.js";
import { CA_URL, createFakeCa } from "./fake-ca.js";
import {
  AUTH_FAILED,
  HOST,
  env,
  fakeSocket,
  startServer,
  type TestServer,
} from "./helpers.js";

let server: TestServer | null = null;
let nonce = "";

beforeEach(() => {
  certs.applyCertificateAuth.mockReset();
  nonce = "";
});

afterEach(async () => {
  await server?.close();
  server = null;
});

async function startWithCa(
  options: {
    principals?: string[];
    signStatus?: number;
    wrongNonce?: boolean;
    requireUsernamePrincipal?: boolean;
    stepCaServed?: boolean;
    /** Leave the profile in the kv key only, like the migration does. */
    viaKv?: boolean;
  } = {},
) {
  const ca = createFakeCa({
    principals: options.principals,
    signStatus: options.signStatus,
    nonce: () => (options.wrongNonce ? "other" : nonce),
  });
  server = await startServer({
    fetch: ca.fetch,
    stepCaServed: options.stepCaServed,
  });
  const created = await server.request("POST", "/profiles", {
    body: {
      name: "Step CA",
      provider: "step-ca",
      vaultAddr: `${CA_URL}/`,
      fingerprint: ca.root.fingerprint,
      provisioner: "oidc",
      requireUsernamePrincipal: options.requireUsernamePrincipal,
    },
  });
  expect(created.status).toBe(201);
  if (options.viaKv) {
    await server.mock.ctx.kv.set("stepCaProfileId", created.body.id);
  } else {
    await server.mock.ctx.settings.setHost(7, "profileId", created.body.id);
  }
  return { ca, profileId: created.body.id as number };
}

/** Starts a sign-in and returns the socket and the authorization URL. */
async function startSignIn(type = "stepca") {
  const socket = fakeSocket();
  await server!.provider(type).startInteraction!({
    userId: "user-1",
    hostId: 7,
    host: { name: "box", ip: "10.0.0.7", username: "root" },
    socket: socket.socket as never,
    requestOrigin: "https://termix.test",
    payload: {},
  });
  const chooser = socket.sent.find((m) => m.stage === "chooser");
  const url = chooser ? new URL(String(chooser.url)) : null;
  nonce = url?.searchParams.get("nonce") ?? "";
  return { socket, url, state: url?.searchParams.get("state") ?? "" };
}

describe("step-ca profiles", () => {
  it("stores the CA fields and normalizes them", async () => {
    const { ca } = await startWithCa();
    const list = await server!.request("GET", "/profiles");
    expect(list.body[0]).toMatchObject({
      provider: "step-ca",
      vaultAddr: CA_URL,
      fingerprint: ca.root.fingerprint,
      provisioner: "oidc",
      sshRole: "",
      requireUsernamePrincipal: true,
    });
  });

  it.each([
    [{ vaultAddr: "http://ca.test" }, /https/],
    [{ fingerprint: "abcd" }, /SHA-256/],
    [{ provisioner: "" }, /fingerprint and provisioner/],
  ])("refuses a bad step-ca profile %#", async (override, error) => {
    server = await startServer();
    const response = await server.request("POST", "/profiles", {
      body: {
        name: "Bad",
        provider: "step-ca",
        vaultAddr: CA_URL,
        fingerprint: "ab".repeat(32),
        provisioner: "oidc",
        ...override,
      },
    });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(error);
  });

  it("does not need an SSH role for step-ca", async () => {
    server = await startServer();
    const response = await server.request("POST", "/profiles", {
      body: {
        name: "CA",
        provider: "step-ca",
        vaultAddr: CA_URL,
        fingerprint: "AB:".repeat(31) + "AB",
        provisioner: "oidc",
      },
    });
    expect(response.status).toBe(201);
    expect(response.body.fingerprint).toBe("ab".repeat(32));
  });
});

describe("issuing a step-ca certificate", () => {
  it("runs the OIDC flow against the CA and stores the certificate sealed", async () => {
    const { ca } = await startWithCa();
    const { socket, url, state } = await startSignIn();

    expect(url?.origin + url?.pathname).toBe("https://idp.test/authorize");
    expect(url?.searchParams.get("client_id")).toBe("termix");
    // The plugin's callback URL, so redirect URIs saved at the IdP still work.
    expect(url?.searchParams.get("redirect_uri")).toBe(
      "https://termix.test/plugin-api/step-ca/callback",
    );
    expect(url?.searchParams.get("code_challenge_method")).toBe("S256");

    // The root is fetched unverified and checked by fingerprint, then pinned.
    expect(ca.calls[0].init?.tls).toEqual({ rejectUnauthorized: false });
    expect(ca.calls[1].init?.tls).toEqual({ ca: ca.root.pem });

    const response = await server!.stepCaCallback(`state=${state}&code=abc`);
    expect(response.status).toBe(200);
    expect(response.text).toContain("Signed in");
    expect(socket.sent.at(-1)).toMatchObject({
      type: "stepca_completed",
      requestId: state,
    });

    const sign = ca.calls.find((call) => call.url.endsWith("/1.0/ssh/sign"));
    expect(JSON.parse(String(sign!.init!.body))).toMatchObject({
      certType: "user",
      principals: ["root"],
      keyID: "alice@example.com",
    });
    expect(sign!.init!.tls).toEqual({ ca: ca.root.pem });

    const row = server!.db.sqlite
      .prepare("SELECT * FROM p_step_ca_certs")
      .get() as Record<string, string>;
    expect(row.user_id).toBe("user-1");
    expect(row.host_id).toBe(7);
    expect(row.email).toBe("alice@example.com");
    expect(row.ssh_cert).toMatch(/^psenc:v1:step-ca:/);
    expect(row.private_key).toMatch(/^psenc:v1:step-ca:/);
    expect(await unsealForPlugin("step-ca", row.private_key)).toContain(
      "BEGIN OPENSSH PRIVATE KEY",
    );
  });

  it("answers a second use of the same callback with an error", async () => {
    await startWithCa();
    const { state } = await startSignIn();
    await server!.stepCaCallback(`state=${state}&code=abc`);
    const again = await server!.stepCaCallback(`state=${state}&code=abc`);
    expect(again.status).toBe(400);
    expect(again.text).toContain("no longer active");
  });

  it("refuses an id token issued for another sign-in", async () => {
    await startWithCa({ wrongNonce: true });
    const { socket, state } = await startSignIn();
    const response = await server!.stepCaCallback(`state=${state}&code=abc`);
    expect(response.status).toBe(400);
    expect(socket.sent.at(-1)).toMatchObject({
      type: "stepca_error",
      error: expect.stringContaining("does not match"),
    });
    expect(
      server!.db.sqlite.prepare("SELECT * FROM p_step_ca_certs").all(),
    ).toHaveLength(0);
  });

  it("reports the CA refusing to sign", async () => {
    await startWithCa({ signStatus: 403 });
    const { socket, state } = await startSignIn();
    await server!.stepCaCallback(`state=${state}&code=abc`);
    expect(socket.sent.at(-1)).toMatchObject({
      type: "stepca_error",
      error: expect.stringContaining("HTTP 403"),
    });
  });

  it("rejects a certificate without the host username", async () => {
    await startWithCa({ principals: ["someone-else"] });
    const { socket, state } = await startSignIn();
    await server!.stepCaCallback(`state=${state}&code=abc`);
    expect(socket.sent.at(-1)).toMatchObject({
      type: "stepca_error",
      error: expect.stringContaining("host username"),
    });
  });

  it("accepts other principals when the profile turned the check off", async () => {
    await startWithCa({
      principals: ["ops-admins"],
      requireUsernamePrincipal: false,
    });
    const { socket, state } = await startSignIn();
    await server!.stepCaCallback(`state=${state}&code=abc`);
    expect(socket.sent.at(-1)).toMatchObject({
      type: "stepca_completed",
      requestId: state,
    });
  });

  it("passes an identity provider error through", async () => {
    await startWithCa();
    const { socket, state } = await startSignIn();
    const response = await server!.stepCaCallback(
      `state=${state}&error=access_denied&error_description=Denied`,
    );
    expect(response.status).toBe(400);
    expect(socket.sent.at(-1)).toMatchObject({
      type: "stepca_error",
      error: "Step CA: Denied",
    });
  });

  it("fails to start when the host has no step-ca profile", async () => {
    server = await startServer();
    await expect(startSignIn()).rejects.toThrow(/No SSH certificate profile/);
  });

  it("tells the terminal when the step-ca feature that serves the callback is off", async () => {
    await startWithCa({ stepCaServed: false });
    const { socket } = await startSignIn();
    expect(socket.sent).toEqual([
      expect.objectContaining({ type: "stepca_config_error" }),
    ]);
  });

  it("lets a pending sign-in be cancelled", async () => {
    await startWithCa();
    const { state } = await startSignIn();
    await server!.provider("stepca").cancelInteraction!({
      userId: "user-1",
      requestId: state,
    } as never);
    const response = await server!.stepCaCallback(`state=${state}&code=abc`);
    expect(response.status).toBe(400);
  });

  it("ignores a cancel from another user", async () => {
    await startWithCa();
    const { state } = await startSignIn();
    await server!.provider("stepca").cancelInteraction!({
      userId: "user-2",
      requestId: state,
    } as never);
    const response = await server!.stepCaCallback(`state=${state}&code=abc`);
    expect(response.status).toBe(200);
  });
});

describe("the provider with a step-ca profile", () => {
  it("asks for a step-ca sign-in without a certificate, for ssh-cert and stepca hosts", async () => {
    await startWithCa();
    for (const type of ["ssh-cert", "stepca"]) {
      const host = { ...HOST, authType: type };
      expect(
        await server!.provider(type).prepare({} as never, host, env()),
      ).toEqual({
        status: "interaction-required",
        interaction: "stepca",
        message: expect.stringContaining("Step CA"),
      });
    }
    expect(certs.applyCertificateAuth).not.toHaveBeenCalled();
  });

  it("gives a stepca host without its own profile the migrated one", async () => {
    await startWithCa({ viaKv: true });
    const stepca = { ...HOST, authType: "stepca" };
    expect(
      (await server!.provider("stepca").prepare({} as never, stepca, env()))
        .status,
    ).toBe("interaction-required");
    // A new ssh-cert host has to pick a profile.
    const plain = { ...HOST, authType: "ssh-cert" };
    expect(
      await server!.provider().prepare({} as never, plain, env()),
    ).toMatchObject({ status: "error" });
    const { state } = await startSignIn();
    expect(state).not.toBe("");
  });

  it("explains a stepca host with no profile at all", async () => {
    server = await startServer();
    const host = { ...HOST, authType: "stepca" };
    expect(
      await server.provider("stepca").prepare({} as never, host, env()),
    ).toMatchObject({
      status: "error",
      message: expect.stringContaining("Step CA is not set up"),
    });
  });

  it("connects with the issued certificate", async () => {
    await startWithCa();
    const { state } = await startSignIn();
    await server!.stepCaCallback(`state=${state}&code=abc`);

    const config: Record<string, unknown> = {};
    const outcome = await server!
      .provider()
      .prepare(config as never, HOST, env());
    expect(outcome).toEqual({ status: "ready" });
    const [passedConfig, , credentials, username] =
      certs.applyCertificateAuth.mock.calls[0];
    expect(passedConfig).toBe(config);
    expect(username).toBe("root");
    expect(credentials.certificate).toMatch(
      /^ssh-ed25519-cert-v01@openssh\.com /,
    );
    expect(credentials.privateKey).toContain("BEGIN OPENSSH PRIVATE KEY");
  });

  it("caches per host, so another host signs in again", async () => {
    await startWithCa();
    const { state } = await startSignIn();
    await server!.stepCaCallback(`state=${state}&code=abc`);
    server!.db.sqlite.prepare("INSERT INTO ssh_data (id) VALUES (8)").run();
    const profileId = (
      server!.db.sqlite.prepare("SELECT id FROM p_vault_profiles").get() as {
        id: number;
      }
    ).id;
    await server!.mock.ctx.settings.setHost(8, "profileId", profileId);
    expect(
      (
        await server!
          .provider()
          .prepare({} as never, { ...HOST, id: 8 }, env("user-1", 8))
      ).status,
    ).toBe("interaction-required");
  });

  it("forgets an expired certificate", async () => {
    await startWithCa();
    const { state } = await startSignIn();
    await server!.stepCaCallback(`state=${state}&code=abc`);
    server!.db.sqlite
      .prepare("UPDATE p_step_ca_certs SET expires_at = ?")
      .run("2000-01-01T00:00:00.000Z");
    const outcome = await server!.provider().prepare({} as never, HOST, env());
    expect(outcome.status).toBe("interaction-required");
    expect(
      server!.db.sqlite.prepare("SELECT * FROM p_step_ca_certs").all(),
    ).toHaveLength(0);
  });

  it("drops an older certificate the host rejects and asks again", async () => {
    await startWithCa();
    const { state } = await startSignIn();
    await server!.stepCaCallback(`state=${state}&code=abc`);
    server!.db.sqlite
      .prepare("UPDATE p_step_ca_certs SET created_at = ?")
      .run("2000-01-01T00:00:00.000Z");
    await server!.provider().prepare({} as never, HOST, env());
    const decision = server!.provider().onAuthFailed!(
      HOST as never,
      env(),
      AUTH_FAILED,
    );
    expect(decision).toMatchObject({
      status: "interaction-required",
      interaction: "stepca",
    });
    await vi.waitFor(() =>
      expect(
        server!.db.sqlite.prepare("SELECT * FROM p_step_ca_certs").all(),
      ).toHaveLength(0),
    );
  });

  it("gives an error instead of a loop when a fresh certificate is refused", async () => {
    await startWithCa();
    const { state } = await startSignIn();
    await server!.stepCaCallback(`state=${state}&code=abc`);
    await server!.provider().prepare({} as never, HOST, env());
    expect(
      server!.provider().onAuthFailed!(HOST as never, env(), AUTH_FAILED),
    ).toMatchObject({
      status: "error",
      message: expect.stringContaining("CA"),
    });
  });
});

describe("stepCaPrivateHosts", () => {
  function fakeCtx(canShare: boolean, privateHosts = "") {
    return {
      rbac: { hasFor: async () => canShare },
      settings: { getAll: async () => ({ privateHosts }) },
    } as never;
  }
  const personal = {
    userId: "user-2",
    shared: false,
    vaultAddr: "https://10.0.0.9:9000",
  };

  it("gives an untrusted profile only the admin's list", async () => {
    expect(await stepCaPrivateHosts(fakeCtx(false), personal)).toEqual([]);
    expect(
      await stepCaPrivateHosts(fakeCtx(false, "idp.lan"), personal),
    ).toEqual(["idp.lan"]);
  });

  it("adds the CA itself for a shared profile or a sharer", async () => {
    expect(
      await stepCaPrivateHosts(fakeCtx(false, "idp.lan"), {
        ...personal,
        shared: true,
      }),
    ).toEqual(["idp.lan", "10.0.0.9"]);
    expect(await stepCaPrivateHosts(fakeCtx(true), personal)).toEqual([
      "10.0.0.9",
    ]);
  });
});
