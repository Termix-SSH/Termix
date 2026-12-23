/**
 * Who may use which profile, which private addresses a sign-in may reach,
 * and the sync and import hooks that carry a host's profile.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../hosts/ssh-certs.js", () => ({
  applyCertificateAuth: vi.fn(),
}));
vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);

import type { PluginFetchInit } from "../../../plugins/sdk/backend.js";
import {
  createFakeVault,
  fakeSocket,
  startServer,
  type TestServer,
} from "./helpers.js";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

const PRIVATE_VAULT = "http://10.0.0.5:8200";

async function signInWith(
  profile: Record<string, unknown>,
  options: {
    permissions?: string[];
    settings?: Record<string, unknown>;
    owner?: string;
  } = {},
) {
  const calls: Array<{ url: string; init?: PluginFetchInit }> = [];
  const vault = createFakeVault();
  server = await startServer({
    permissions: options.permissions,
    settings: options.settings,
    fetch: (url, init) => {
      calls.push({ url, init });
      return vault.fetch(url, init);
    },
    hostOwner: () => options.owner ?? "user-1",
  });
  const created = await server.request("POST", "/profiles", {
    user: options.owner ?? "user-1",
    body: { name: "P", sshRole: "ops", ...profile },
  });
  expect(created.status).toBe(201);
  await server.mock.ctx.settings.setHost(7, "profileId", created.body.id);
  const socket = fakeSocket();
  await server.provider("vault").startInteraction!({
    userId: options.owner ?? "user-1",
    hostId: 7,
    host: { name: "box", ip: "10.0.0.7", username: "root" },
    socket: socket.socket as never,
    requestOrigin: "https://termix.test",
    payload: {},
  });
  return { calls, socket };
}

describe("private address guard", () => {
  it("lets a personal profile from someone who cannot share reach no private host", async () => {
    const { calls } = await signInWith(
      { vaultAddr: PRIVATE_VAULT },
      { permissions: ["vault.use"] },
    );
    expect(calls[0].url).toContain("10.0.0.5");
    expect(calls[0].init?.allowPrivateHosts).toEqual([]);
  });

  it("lets it reach a host the admin listed", async () => {
    const { calls } = await signInWith(
      { vaultAddr: PRIVATE_VAULT },
      {
        permissions: ["vault.use"],
        settings: { privateHosts: "vault.lan\n10.0.0.5" },
      },
    );
    expect(calls[0].init?.allowPrivateHosts).toEqual(["10.0.0.5"]);
  });

  it("lets a sharer's profile reach only its own Vault", async () => {
    const { calls } = await signInWith({ vaultAddr: PRIVATE_VAULT });
    for (const call of calls) {
      expect(call.init?.allowPrivateHosts).toEqual(["10.0.0.5"]);
    }
  });
});

describe("profile ownership", () => {
  it("never signs in with someone else's private profile", async () => {
    server = await startServer({ hostOwner: () => "user-2" });
    const theirs = await server.request("POST", "/profiles", {
      body: { name: "Mine", vaultAddr: PRIVATE_VAULT, sshRole: "ops" },
    });
    await server.mock.ctx.settings.setHost(7, "profileId", theirs.body.id);
    const socket = fakeSocket();
    await expect(
      server.provider("vault").startInteraction!({
        userId: "user-2",
        hostId: 7,
        host: { name: "box", ip: "10.0.0.7", username: "root" },
        socket: socket.socket as never,
        requestOrigin: "https://termix.test",
        payload: {},
      }),
    ).rejects.toThrow(/No SSH certificate profile/);
  });

  it("does not let another user edit or delete a profile", async () => {
    server = await startServer();
    const created = await server.request("POST", "/profiles", {
      body: {
        name: "Mine",
        vaultAddr: PRIVATE_VAULT,
        sshRole: "ops",
        shared: true,
      },
    });
    const id = created.body.id;
    expect(
      (
        await server.request("PUT", `/profiles/${id}`, {
          user: "user-2",
          body: { name: "Taken" },
        })
      ).status,
    ).toBe(403);
    expect(
      (await server.request("DELETE", `/profiles/${id}`, { user: "user-2" }))
        .status,
    ).toBe(403);
  });
});

describe("host setting hooks", () => {
  it("syncs a host's profile by its sync id", async () => {
    server = await startServer();
    const created = await server.request("POST", "/profiles", {
      body: { name: "P", vaultAddr: PRIVATE_VAULT, sshRole: "ops" },
    });
    const sync = (await server.mock.ctx.registry.consume(
      "vault.hostSettingsSync",
    )) as {
      exportValue: (key: string, value: unknown) => Promise<unknown>;
      importValue: (key: string, value: unknown) => Promise<unknown>;
    };
    const syncId = await sync.exportValue("profileId", created.body.id);
    expect(typeof syncId).toBe("string");
    expect(await sync.importValue("profileId", syncId)).toBe(created.body.id);
    expect(await sync.importValue("profileId", "unknown")).toBeNull();
    expect(await sync.exportValue("other", 5)).toBe(5);
  });

  it("gives an imported 26.12 Step CA host the migrated profile", async () => {
    server = await startServer();
    const normalize = (await server.mock.ctx.registry.consume(
      "vault.hostImportNormalizer",
    )) as (raw: Record<string, unknown>) => Promise<unknown>;
    expect(await normalize({ authType: "stepca" })).toBeNull();
    await server.mock.ctx.kv.set("stepCaProfileId", 12);
    expect(await normalize({ authType: "stepca" })).toEqual({ profileId: 12 });
    expect(
      await normalize({
        authType: "stepca",
        pluginSettings: { vault: { profileId: 3 } },
      }),
    ).toBeNull();
    expect(await normalize({ authType: "vault" })).toBeNull();
    expect(await normalize({ authType: "ssh-cert" })).toBeNull();
  });
});
