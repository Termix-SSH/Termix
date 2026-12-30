import { beforeEach, describe, expect, it } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import {
  createVaultSessions,
  type SessionSource,
} from "../../../features/secret-sources/bitwarden/vault-sessions.js";
import { featureContextOf } from "../../fixtures/feature-context.js";
import { makeAccount, type TestAccount } from "./bitwarden-fixture.js";
import { manifest } from "./helpers.js";

const HOUR = 3_600_000;
const source: SessionSource = {
  id: "src",
  baseUrl: "https://vault.example.com",
  credential: "",
};
const target = { baseUrl: source.baseUrl, allowedPrivateHosts: [] };

let account: TestAccount;

/** A server whose refresh tokens work once, like Bitwarden's. */
async function setUp() {
  account ??= await makeAccount("alice@example.com", "master");
  const state = {
    clock: 1_000_000,
    refresh: 0,
    refreshes: 0,
    syncs: 0,
    refreshStatus: 200,
    syncAnswers: [] as Response[],
    beforeRefresh: async () => {},
  };
  const token = () => ({
    access_token: `h.${Buffer.from(JSON.stringify({ email: account.email })).toString("base64url")}.s`,
    expires_in: 3600,
    refresh_token: `refresh-${state.refresh}`,
    Key: account.encryptedUserKey,
    Kdf: 0,
    KdfIterations: account.kdf.iterations,
  });
  const fetch = async (url: string, init?: { body?: string }) => {
    const { pathname } = new URL(url);
    if (pathname === "/identity/accounts/prelogin") {
      return Response.json({ kdf: 0, kdfIterations: account.kdf.iterations });
    }
    if (pathname === "/identity/connect/token") {
      const form = new URLSearchParams(init?.body ?? "");
      if (form.get("grant_type") !== "refresh_token") {
        return Response.json(token());
      }
      state.refreshes += 1;
      await state.beforeRefresh();
      if (state.refreshStatus !== 200) {
        return Response.json({}, { status: state.refreshStatus });
      }
      if (form.get("refresh_token") !== `refresh-${state.refresh}`) {
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      state.refresh += 1;
      return Response.json(token());
    }
    state.syncs += 1;
    return state.syncAnswers.shift() ?? Response.json({ ciphers: [] });
  };
  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    actor: "alice",
    fetch: fetch as never,
  });
  const sessions = createVaultSessions(
    await featureContextOf(mock),
    () => state.clock,
  );
  const unlock = (user = "alice") =>
    sessions.unlock(source, user, target, {
      method: "password",
      email: account.email,
      password: "master",
    });
  const open = (user = "alice") => sessions.open(source, user, target);
  return { state, sessions, unlock, open, mock };
}

describe("an unlocked Bitwarden vault", () => {
  let vault: Awaited<ReturnType<typeof setUp>>;
  beforeEach(async () => {
    vault = await setUp();
    await vault.unlock();
  });

  it("renews its token once when many hosts connect together", async () => {
    vault.state.clock += HOUR;
    await Promise.all(Array.from({ length: 20 }, () => vault.open()));
    expect(vault.state.refreshes).toBe(1);
    expect(vault.state.syncs).toBe(1);
  });

  it("stays unlocked while the server is busy or down", async () => {
    vault.state.clock += HOUR;
    for (const status of [429, 500, 503]) {
      vault.state.refreshStatus = status;
      await expect(vault.open()).rejects.toThrow(`HTTP ${status}`);
    }
    vault.state.refreshStatus = 200;
    await vault.open();
    expect(await vault.sessions.status("src", "alice")).toMatchObject({
      unlocked: true,
    });
  });

  it("asks to unlock again once the server ended the session", async () => {
    vault.state.clock += HOUR;
    vault.state.refreshStatus = 400;
    await expect(vault.open()).rejects.toMatchObject({
      code: "unlock-required",
    });
    expect((await vault.sessions.status("src", "alice")).unlocked).toBe(false);
  });

  it("tries a new token when the old one is refused, then asks to unlock", async () => {
    const refused = () => new Response(null, { status: 401 });
    vault.state.syncAnswers = [refused()];
    await vault.open();
    expect(vault.state.refreshes).toBe(1);

    vault.state.clock += 31_000;
    vault.state.syncAnswers = [refused(), refused()];
    await expect(vault.open()).rejects.toMatchObject({
      code: "unlock-required",
    });
  });

  it("stays locked when it was locked while a renewal was running", async () => {
    vault.state.clock += HOUR;
    let arrived = () => {};
    let answer = () => {};
    const reached = new Promise<void>((resolve) => (arrived = resolve));
    vault.state.beforeRefresh = () => {
      arrived();
      return new Promise<void>((resolve) => (answer = resolve));
    };
    const opening = vault.open();
    await reached;
    const locking = vault.sessions.clear("src", "alice");
    answer();
    await Promise.all([opening, locking]);
    expect((await vault.sessions.status("src", "alice")).unlocked).toBe(false);
    await expect(vault.open()).rejects.toMatchObject({
      code: "unlock-required",
    });
  });

  it("does not take a broken answer for an empty vault", async () => {
    vault.state.syncAnswers = [new Response("<html>busy</html>")];
    await expect(vault.open()).rejects.toThrow(/not a vault/);
    await vault.open();
  });

  it("runs out after its hours and forgets the key", async () => {
    vault.state.clock += 9 * HOUR;
    expect((await vault.sessions.status("src", "alice")).unlocked).toBe(false);
    expect(await vault.mock.ctx.kv.get("sessions:src")).toBeNull();
  });

  it("remembers everyone who unlocks at the same time, and locks them all", async () => {
    const people = ["bob", "carol", "dave"];
    await Promise.all(people.map((user) => vault.unlock(user)));
    const unlocked = async () =>
      (
        await Promise.all(
          ["alice", ...people].map((user) =>
            vault.sessions.status("src", user),
          ),
        )
      ).filter((status) => status.unlocked).length;
    expect(await unlocked()).toBe(4);
    await vault.sessions.clearAll("src", "alice");
    expect(await unlocked()).toBe(1);
    await vault.sessions.forget("src");
    expect(await unlocked()).toBe(0);
    expect(await vault.mock.ctx.kv.list()).toEqual([]);
  });
});
