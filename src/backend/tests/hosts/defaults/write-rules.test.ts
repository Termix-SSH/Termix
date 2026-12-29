import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  defaults: [] as Array<Record<string, unknown>>,
}));

vi.mock("../../../hosts/host-settings-plugins.js", () => ({
  hostSettingsPlugins: () => [],
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentSettingsRepository: () => ({ get: async () => null }),
  createCurrentHostDefaultsRepository: () => ({
    listForUsers: async () => db.defaults,
    listFolders: async () => [],
    listHostPlacement: async () => [],
  }),
}));

const { applyHostDefaultsToWrite } =
  await import("../../../hosts/defaults/write-rules.js");
const { applyOverrideChange } =
  await import("../../../hosts/defaults/overrides.js");

function userDefault(key: string, value: unknown) {
  db.defaults.push({
    level: "user",
    userId: "u1",
    folderId: null,
    namespace: "core",
    key,
    value: JSON.stringify(value),
  });
}

beforeEach(() => {
  db.defaults = [];
});

describe("applyHostDefaultsToWrite", () => {
  it("takes the editor's list as the answer and fills what it inherits", async () => {
    userDefault("sshPort", 2022);
    const columns: Record<string, unknown> = {
      sshPort: 9999,
      port: 9999,
      connectionType: "ssh",
    };
    const overrides = await applyHostDefaultsToWrite({
      ownerId: "u1",
      hostId: null,
      columns,
      body: { defaultOverrides: { core: [], term: ["fontSize"] } },
    });
    expect(columns.sshPort).toBe(2022);
    expect(columns.port).toBe(2022);
    expect(overrides.core).toEqual([]);
    expect(overrides.term).toEqual(["fontSize"]);
  });

  it.each([
    ["a new host", null, { agentForwarding: true }, true],
    [
      "a new host that says no",
      null,
      { agentForwarding: true, agentAsk: false },
      false,
    ],
    ["a new host without forwarding", null, {}, undefined],
    [
      "an old host",
      { agentForwarding: true },
      { agentForwarding: true },
      undefined,
    ],
    ["an old host turned on now", {}, { agentForwarding: true }, true],
    [
      "a phone app that doesn't know the option",
      { agentForwarding: true, agentAsk: true },
      { agentForwarding: true },
      true,
    ],
    [
      "a phone app on a host that does not ask",
      { agentForwarding: true, agentAsk: false },
      { agentForwarding: true },
      false,
    ],
  ])("asks before a key is used: %s", async (_name, before, sent, asks) => {
    const columns: Record<string, unknown> = {
      sshOptions: JSON.stringify(sent),
    };
    await applyHostDefaultsToWrite({
      ownerId: "u1",
      hostId: before ? 5 : null,
      columns,
      body: { sshOptions: sent },
      stored: before
        ? ({ id: 5, userId: "u1", sshOptions: JSON.stringify(before) } as never)
        : null,
    });
    expect(JSON.parse(columns.sshOptions as string).agentAsk).toBe(asks);
  });

  it("asks on a host that gets forwarding from a default, not on an old one", async () => {
    userDefault("agentForwarding", true);
    const fresh: Record<string, unknown> = {};
    await applyHostDefaultsToWrite({
      ownerId: "u1",
      hostId: null,
      columns: fresh,
      body: {},
    });
    expect(JSON.parse(fresh.sshOptions as string)).toMatchObject({
      agentForwarding: true,
      agentAsk: true,
    });
    const old: Record<string, unknown> = { sshOptions: "{}" };
    await applyHostDefaultsToWrite({
      ownerId: "u1",
      hostId: 5,
      columns: old,
      body: { defaultOverrides: { core: [] } },
      stored: {
        id: 5,
        userId: "u1",
        sshOptions: JSON.stringify({ agentForwarding: true }),
      } as never,
    });
    expect(JSON.parse(old.sshOptions as string).agentAsk).toBeUndefined();
  });

  it.each([
    ["with overrides", { defaultOverrides: { core: ["username"] } }],
    ["without overrides", { username: "root" }],
  ])(
    "keeps the careful mark on a save from an old client %s",
    async (_, body) => {
      const columns: Record<string, unknown> = { username: "root" };
      const overrides = await applyHostDefaultsToWrite({
        ownerId: "u1",
        hostId: 5,
        columns,
        body,
        stored: {
          id: 5,
          userId: "u1",
          username: "root",
          careful: true,
          defaultOverrides: JSON.stringify({ core: ["careful"] }),
        } as never,
      });
      expect(overrides.core).toContain("careful");
      expect(columns.careful ?? true).toBe(true);
    },
  );

  it("takes the careful mark off when a client that knows it says so", async () => {
    const stored = {
      id: 5,
      userId: "u1",
      careful: true,
      defaultOverrides: JSON.stringify({ core: ["careful"] }),
    } as never;
    const off: Record<string, unknown> = { careful: false };
    await applyHostDefaultsToWrite({
      ownerId: "u1",
      hostId: 5,
      columns: off,
      body: { careful: false, defaultOverrides: { core: ["careful"] } },
      stored,
    });
    expect(off.careful).toBe(false);
  });

  it("inherits what a create leaves out, and keeps what it sets", async () => {
    userDefault("sshPort", 2022);
    userDefault("statusCheckEnabled", false);
    const columns: Record<string, unknown> = {
      sshPort: 22,
      port: 22,
      statusCheckEnabled: 1,
      username: "deploy",
      connectionType: "ssh",
    };
    const overrides = await applyHostDefaultsToWrite({
      ownerId: "u1",
      hostId: null,
      columns,
      body: { ip: "10.0.0.1", port: 22, username: "deploy" },
    });
    expect(columns.statusCheckEnabled).toBe(false);
    // The port was sent and differs from the default, so it is the host's.
    expect(overrides.core).toContain("sshPort");
    expect(columns.sshPort).toBe(22);
    expect(overrides.core).toContain("username");
  });

  it("marks a changed key on an update without a list, and keeps the rest", async () => {
    userDefault("sshPort", 2022);
    const stored = {
      id: 5,
      userId: "u1",
      sshPort: 2022,
      port: 2022,
      statusCheckEnabled: true,
      username: "root",
      defaultOverrides: JSON.stringify({ core: ["username"] }),
    };
    const columns: Record<string, unknown> = {
      sshPort: 2022,
      port: 2022,
      statusCheckEnabled: 0,
      username: "root",
    };
    const overrides = await applyHostDefaultsToWrite({
      ownerId: "u1",
      hostId: 5,
      columns,
      body: {},
      stored: stored as never,
    });
    expect(overrides.core).toEqual(["statusCheckEnabled", "username"]);
  });

  it("keeps a changed auth type on an update without a list", async () => {
    userDefault("auth", { authType: "credential", credentialId: 3 });
    const stored = {
      id: 5,
      userId: "u1",
      authType: "credential",
      credentialId: 3,
      defaultOverrides: JSON.stringify({ core: ["username"] }),
    };
    const columns: Record<string, unknown> = {
      authType: "vault",
      credentialId: null,
      overrideCredentialUsername: 0,
    };
    const overrides = await applyHostDefaultsToWrite({
      ownerId: "u1",
      hostId: 5,
      columns,
      body: { authType: "vault", credentialId: 0 },
      stored: stored as never,
    });
    expect(columns.authType).toBe("vault");
    expect(overrides.core).toContain("auth");
  });

  it("keeps a locked key's state for a shared editor", async () => {
    const overrides = await applyHostDefaultsToWrite({
      ownerId: "u1",
      hostId: 5,
      columns: {},
      body: { defaultOverrides: { core: [] } },
      stored: {
        id: 5,
        userId: "u1",
        defaultOverrides: JSON.stringify({ core: ["auth"] }),
      } as never,
      lockedKeys: ["auth"],
    });
    expect(overrides.core).toContain("auth");
  });
});

describe("applyOverrideChange", () => {
  it("adds and removes keys, per namespace", () => {
    const next = applyOverrideChange(
      { core: ["sshPort"], term: ["fontSize", "theme"] },
      { own: [["core", "username"]], inherit: [["term", "theme"]] },
    );
    expect(next).toEqual({ core: ["sshPort", "username"], term: ["fontSize"] });
  });

  it("leaves a namespace nobody classified yet to its first pass", () => {
    expect(applyOverrideChange({ core: [] }, { own: [["term", "x"]] })).toEqual(
      { core: [] },
    );
    expect(applyOverrideChange(null, { own: [["core", "x"]] })).toEqual({});
  });

  it("resets everything, known namespaces included", () => {
    expect(
      applyOverrideChange({ core: ["a"] }, { inheritAll: true }, [
        "core",
        "term",
      ]),
    ).toEqual({ core: [], term: [] });
  });
});
