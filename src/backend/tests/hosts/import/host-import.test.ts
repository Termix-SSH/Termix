import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  list: vi.fn(),
  applyDefaults: vi.fn(async () => {}),
  credentials: vi.fn(async (): Promise<Record<string, unknown>[]> => []),
  createCredential: vi.fn(),
  findCredential: vi.fn(),
}));
vi.mock("../../../hosts/host-plugin-settings.js", () => ({
  applyPluginHostImportSettings: vi.fn(),
  setHostPluginEnabled: vi.fn(),
}));
vi.mock("../../../hosts/follow-host-write.js", () => ({
  followHostWrite: async () => {},
}));
vi.mock("../../../hosts/defaults/index.js", () => ({
  applyHostDefaultsToWrite: async () => ({ core: [] }),
  applyDefaultsAfterHostWrite: async () => {},
  loadDefaultsContext: async () => ({ placement: new Map() }),
  applyDefaultsAfterHostWrites: mocks.applyDefaults,
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostDefaultsRepository: () => ({ listHosts: async () => [] }),
  createCurrentCredentialRepository: () => ({
    listDecryptedByUserId: mocks.credentials,
    listByUserId: mocks.credentials,
    createEncryptedForUser: mocks.createCredential,
    findByIdForUser: mocks.findCredential,
    findDecryptedByIdForUser: mocks.findCredential,
  }),
  createCurrentHostRepository: () => ({
    createEncryptedForUser: mocks.create,
    updateEncryptedForUser: mocks.update,
    deleteForUser: mocks.remove,
  }),
  createCurrentHostResolutionRepository: () => ({
    findHostsByUserId: mocks.list,
  }),
}));

import {
  ImportError,
  runBulkImport,
  runSshConfigImport,
  runGraphImport,
} from "../../../hosts/import/host-import.js";
import { pluginEvents, TOPICS } from "../../../plugins/events.js";
import { registerSshAuthProvider } from "../../../hosts/connect/auth-provider-registry.js";

const good = {
  ip: "192.0.2.1",
  port: 22,
  username: "alice",
  authType: "none",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue([]);
  mocks.remove.mockResolvedValue({ syncId: null });
  mocks.credentials.mockResolvedValue([]);
});

describe("runBulkImport", () => {
  it.each([
    ["rdp", 3389],
    ["vnc", 5900],
  ])(
    "imports the separate SSH port for a %s host",
    async (connectionType, port) => {
      mocks.create.mockResolvedValueOnce({ id: 11 });
      const result = await runBulkImport("u1", {
        hosts: [
          { ...good, connectionType, port, enableSsh: true, sshPort: 2222 },
        ],
      });
      expect(result).toMatchObject({ success: 1, failed: 0 });
      expect(mocks.create).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({
          connectionType,
          port,
          enableSsh: true,
          sshPort: 2222,
        }),
      );
    },
  );

  it("creates hosts, returns their ids and tells listeners", async () => {
    mocks.create.mockResolvedValueOnce({ id: 11 });
    const created: unknown[] = [];
    const off = pluginEvents.on(TOPICS.hostCreated, (p) => created.push(p));
    try {
      const result = await runBulkImport("u1", { hosts: [good] });
      expect(result).toMatchObject({ success: 1, failed: 0 });
      expect(result.createdHostIds).toEqual([11]);
      expect(mocks.applyDefaults).toHaveBeenCalledWith([11]);
    } finally {
      off();
    }
    expect(created).toEqual([{ hostId: 11, userId: "u1" }]);
  });

  it("refuses an empty list and more than 100 hosts", async () => {
    await expect(runBulkImport("u1", { hosts: [] })).rejects.toBeInstanceOf(
      ImportError,
    );
    await expect(
      runBulkImport("u1", {
        hosts: Array.from({ length: 101 }, () => ({ ...good })),
      }),
    ).rejects.toThrow(/Maximum 100/);
  });

  it("keeps the rows that worked when atomic is off", async () => {
    mocks.create.mockResolvedValueOnce({ id: 11 });
    const result = await runBulkImport("u1", {
      hosts: [good, { ...good, ip: "" }],
    });
    expect(result).toMatchObject({ success: 1, failed: 1 });
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("deletes what it created and stays quiet when atomic and a row fails", async () => {
    mocks.create
      .mockResolvedValueOnce({ id: 11 })
      .mockResolvedValueOnce({ id: 12 });
    const events: unknown[] = [];
    const off = pluginEvents.on(TOPICS.hostCreated, (p) => events.push(p));
    try {
      const result = await runBulkImport("u1", {
        hosts: [good, { ...good, ip: "192.0.2.2" }, { ...good, ip: "" }],
        atomic: true,
      });
      expect(result.rolledBack).toBe(true);
      expect(result.success).toBe(0);
      expect(result.createdHostIds).toEqual([]);
      expect(result.failed).toBe(1);
    } finally {
      off();
    }
    expect(mocks.remove.mock.calls.map((call) => call[1])).toEqual([12, 11]);
    expect(mocks.applyDefaults).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it("matches a host without jump hosts the same way as before", async () => {
    mocks.list.mockResolvedValue([
      { id: 12, ip: "192.0.2.1", port: 22, username: "alice", jumpHosts: null },
    ]);
    const result = await runBulkImport("u1", { hosts: [good] });
    expect(result).toMatchObject({ success: 0, skipped: 1 });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("keeps hosts that share ip, port and user but jump differently", async () => {
    mocks.list.mockResolvedValue([
      {
        id: 12,
        ip: "192.0.2.11",
        port: 22,
        username: "runner",
        jumpHosts: JSON.stringify([{ hostId: 3 }]),
      },
    ]);
    mocks.create.mockReset();
    let nextId = 21;
    mocks.create.mockImplementation(async () => ({ id: nextId++ }));
    const bastion = (exportId: number, ip: string) => ({
      exportId,
      ip,
      port: 22,
      username: "ops",
      authType: "none",
    });
    const behind = (exportId: number, jumpHostId: number) => ({
      ...good,
      exportId,
      ip: "192.0.2.11",
      username: "runner",
      jumpHosts: [{ hostId: jumpHostId }],
    });
    try {
      const result = await runBulkImport("u1", {
        hosts: [
          bastion(7, "203.0.113.7"),
          bastion(8, "203.0.113.8"),
          behind(11, 7),
          behind(12, 8),
        ],
      });
      expect(result).toMatchObject({ success: 4, skipped: 0, failed: 0 });
      expect(result.createdHostIds).toEqual([21, 22, 23, 24]);
      expect(mocks.create.mock.calls[2][1].jumpHosts).toBe(
        JSON.stringify([{ hostId: 21 }]),
      );
      expect(mocks.create.mock.calls[3][1].jumpHosts).toBe(
        JSON.stringify([{ hostId: 22 }]),
      );
    } finally {
      mocks.create.mockReset();
    }
  });

  it("overwrites only the host behind the same jump host", async () => {
    mocks.list.mockResolvedValue([
      { id: 3, ip: "203.0.113.7", port: 22, username: "ops", jumpHosts: null },
      {
        id: 12,
        ip: "192.0.2.11",
        port: 22,
        username: "runner",
        jumpHosts: JSON.stringify([{ hostId: 3 }]),
      },
    ]);
    mocks.update.mockImplementation(async (_u: string, id: number) => ({ id }));
    let nextId = 21;
    mocks.create.mockImplementation(async () => ({ id: nextId++ }));
    const bastion = (exportId: number, ip: string) => ({
      exportId,
      ip,
      port: 22,
      username: "ops",
      authType: "none",
    });
    const behind = (exportId: number, jumpHostId: number) => ({
      ...good,
      exportId,
      ip: "192.0.2.11",
      username: "runner",
      jumpHosts: [{ hostId: jumpHostId }],
    });
    try {
      const result = await runBulkImport("u1", {
        hosts: [
          bastion(7, "203.0.113.7"),
          bastion(8, "203.0.113.8"),
          behind(11, 7),
          behind(12, 8),
        ],
        overwrite: true,
      });
      expect(result).toMatchObject({ success: 2, updated: 2, failed: 0 });
      expect(mocks.update.mock.calls.map((call) => call[1])).toEqual([3, 12]);
      expect(mocks.update.mock.calls[1][2].jumpHosts).toBe(
        JSON.stringify([{ hostId: 3 }]),
      );
      expect(mocks.create.mock.calls[1][1].jumpHosts).toBe(
        JSON.stringify([{ hostId: 21 }]),
      );
    } finally {
      mocks.create.mockReset();
      mocks.update.mockReset();
    }
  });

  it("nests a sub-host under its imported parent", async () => {
    mocks.create.mockReset();
    let nextId = 31;
    mocks.create.mockImplementation(async () => ({ id: nextId++ }));
    try {
      const result = await runBulkImport("u1", {
        hosts: [
          { ...good, exportId: 5, ip: "192.0.2.5", parentHostId: 4 },
          { ...good, exportId: 4, ip: "192.0.2.4", folder: "Prod" },
          { ...good, exportId: 6, ip: "192.0.2.6", parentHostId: 99 },
        ],
      });
      expect(result).toMatchObject({ success: 3, failed: 0 });
      const byIp = (ip: string) =>
        mocks.create.mock.calls.find((call) => call[1].ip === ip)![1];
      expect(byIp("192.0.2.4")).toMatchObject({ folder: "Prod" });
      expect(byIp("192.0.2.5")).toMatchObject({
        parentHostId: 31,
        folder: null,
      });
      expect(byIp("192.0.2.6")).not.toHaveProperty("parentHostId");
    } finally {
      mocks.create.mockReset();
    }
  });

  it("takes the careful mark over", async () => {
    mocks.create.mockResolvedValueOnce({ id: 11 });
    await runBulkImport("u1", { hosts: [{ ...good, careful: true }] });
    expect(mocks.create.mock.calls[0][1]).toMatchObject({ careful: true });
  });

  it("imports hosts from a share export that has no passwords or keys", async () => {
    mocks.create
      .mockResolvedValueOnce({ id: 11 })
      .mockResolvedValueOnce({ id: 12 });
    const result = await runBulkImport("u1", {
      hosts: [
        { ...good, authType: "password", password: null },
        { ...good, ip: "192.0.2.2", authType: "key", key: null },
      ],
    });
    expect(result).toMatchObject({ success: 2, failed: 0, errors: [] });
    expect(mocks.create.mock.calls[0][1]).toMatchObject({
      authType: "password",
      password: null,
    });
    expect(mocks.create.mock.calls[1][1]).toMatchObject({
      authType: "key",
      key: null,
    });
  });

  it("keeps saved secrets when an overwrite brings none", async () => {
    mocks.list.mockResolvedValue([
      { id: 12, ip: "192.0.2.1", port: 22, username: "alice", jumpHosts: null },
    ]);
    mocks.update.mockResolvedValue({ id: 12 });
    const result = await runBulkImport("u1", {
      hosts: [
        { ...good, authType: "password", password: null, sudoPassword: null },
      ],
      overwrite: true,
    });
    expect(result).toMatchObject({ updated: 1, failed: 0 });
    const written = mocks.update.mock.calls[0][2];
    expect(written).not.toHaveProperty("password");
    expect(written).not.toHaveProperty("sudoPassword");
    expect(written).toMatchObject({ authType: "password" });
  });

  it("clears the password when an overwrite moves the host to a credential", async () => {
    mocks.list.mockResolvedValue([
      { id: 12, ip: "192.0.2.1", port: 22, username: "alice", jumpHosts: null },
    ]);
    mocks.update.mockResolvedValue({ id: 12 });
    mocks.credentials.mockResolvedValue([{ id: 7, name: "Prod" }]);
    mocks.findCredential.mockResolvedValue({ id: 7 });
    await runBulkImport("u1", {
      hosts: [{ ...good, authType: "credential", credentialAlias: "Prod" }],
      overwrite: true,
    });
    expect(mocks.update.mock.calls[0][2]).toMatchObject({
      password: null,
      credentialId: 7,
    });
  });

  it("uses the credential alias over a credential id from another account", async () => {
    mocks.credentials.mockResolvedValue([
      { id: 3, name: "Other" },
      { id: 7, name: "Prod" },
    ]);
    mocks.findCredential.mockImplementation(async (_u: string, id: number) =>
      id === 7 ? { id: 7 } : null,
    );
    mocks.create.mockResolvedValueOnce({ id: 11 });
    const result = await runBulkImport("u1", {
      hosts: [
        {
          ...good,
          authType: "credential",
          credentialId: 99,
          credentialAlias: "prod",
        },
      ],
    });
    expect(result).toMatchObject({ success: 1, failed: 0 });
    expect(mocks.create.mock.calls[0][1]).toMatchObject({ credentialId: 7 });
  });

  it("never signs in with some other credential when the row's own is not here", async () => {
    mocks.credentials.mockResolvedValue([{ id: 3, name: "Other" }]);
    mocks.findCredential.mockResolvedValue(null);
    mocks.create
      .mockResolvedValueOnce({ id: 11 })
      .mockResolvedValueOnce({ id: 12 });
    const row = { ...good, authType: "credential", credentialId: 99 };
    const result = await runBulkImport("u1", {
      hosts: [{ ...row }, { ...row, ip: "192.0.2.2", password: "own" }],
    });
    expect(result).toMatchObject({ success: 2, failed: 0 });
    expect(result.errors).toEqual([
      "Host 1: its saved login is not one of yours, so it has none yet",
    ]);
    expect(mocks.create.mock.calls[0][1]).toMatchObject({
      authType: "password",
      credentialId: null,
      password: null,
    });
    expect(mocks.create.mock.calls[1][1]).toMatchObject({
      authType: "password",
      credentialId: null,
      password: "own",
    });
  });

  it("does not link a saved login from another server by its number", async () => {
    // Login 3 here is someone else's key, not the one the file was made with.
    mocks.credentials.mockResolvedValue([{ id: 3, name: "root" }]);
    mocks.findCredential.mockResolvedValue({ id: 3, key: "OTHER-KEY" });
    mocks.create.mockResolvedValue({ id: 11 });
    const row = { ...good, authType: "credential", credentialId: 3 };
    const result = await runBulkImport("u1", {
      hosts: [
        { ...row, key: "FILE-KEY" },
        { ...row, ip: "192.0.2.2", credentialAlias: "gone", password: "pw" },
        { ...row, ip: "192.0.2.3", credentialAlias: "ROOT", key: "OTHER-KEY" },
      ],
    });
    expect(result).toMatchObject({ success: 3, failed: 0, errors: [] });
    expect(mocks.create.mock.calls.map((call) => call[1])).toMatchObject([
      { authType: "key", credentialId: null, key: "FILE-KEY" },
      { authType: "password", credentialId: null, password: "pw" },
      { authType: "credential", credentialId: 3, key: null },
    ]);
  });

  it("leaves what the file does not mention alone when overwriting", async () => {
    mocks.list.mockResolvedValue([
      { id: 12, ip: "192.0.2.1", port: 22, username: "alice", jumpHosts: null },
    ]);
    mocks.update.mockResolvedValue({ id: 12 });
    mocks.findCredential.mockResolvedValue(null);
    await runBulkImport("u1", {
      hosts: [
        { ...good, notes: "new", authType: "credential", credentialId: 99 },
      ],
      overwrite: true,
    });
    const written = mocks.update.mock.calls[0][2];
    expect(written).toMatchObject({ notes: "new", ip: "192.0.2.1" });
    for (const column of [
      "authType",
      "credentialId",
      "password",
      "key",
      "folder",
      "tags",
      "pin",
      "socks5Host",
      "sshOptions",
    ]) {
      expect(written).not.toHaveProperty(column);
    }
  });

  it("stores an old alias type as the type it stands for", async () => {
    const prepare = async () => ({ status: "ready" as const });
    const off = [
      registerSshAuthProvider({
        type: "ssh-cert",
        pluginId: "vault",
        labelKey: "x",
        prepare,
      }),
      ...["vault", "stepca"].map((type) =>
        registerSshAuthProvider({
          type,
          pluginId: "vault",
          labelKey: "x",
          aliasOf: "ssh-cert",
          prepare,
        }),
      ),
    ];
    try {
      mocks.create
        .mockResolvedValueOnce({ id: 11 })
        .mockResolvedValueOnce({ id: 12 })
        .mockResolvedValueOnce({ id: 13 });
      const result = await runBulkImport("u1", {
        hosts: ["vault", "stepca", "ssh-cert"].map((authType, i) => ({
          ...good,
          ip: `192.0.2.${i + 1}`,
          authType,
        })),
      });
      expect(result).toMatchObject({ success: 3, failed: 0 });
      expect(mocks.create.mock.calls.map((call) => call[1].authType)).toEqual([
        "ssh-cert",
        "ssh-cert",
        "ssh-cert",
      ]);
    } finally {
      off.forEach((dispose) => dispose());
    }
  });

  it("refuses overwrite together with atomic", async () => {
    await expect(
      runBulkImport("u1", { hosts: [good], overwrite: true, atomic: true }),
    ).rejects.toThrow(/cannot overwrite/);
  });
});

describe("runSshConfigImport", () => {
  const config = "Host web\n  HostName 192.0.2.9\n  User bob\n";

  it("imports Host blocks", async () => {
    mocks.create.mockResolvedValueOnce({ id: 31 });
    const result = await runSshConfigImport("u1", { content: config });
    expect(result).toMatchObject({ success: 1, createdHostIds: [31] });
  });

  it("keeps the login and folder of a host it overwrites", async () => {
    mocks.list.mockResolvedValue([
      { id: 12, ip: "192.0.2.9", port: 22, username: "bob", jumpHosts: null },
    ]);
    mocks.update.mockResolvedValue({ id: 12 });
    for (const more of ["", "  IdentityFile ~/.ssh/id_ed25519\n"]) {
      mocks.update.mockClear();
      const result = await runSshConfigImport("u1", {
        content: `${config}  AddressFamily inet6\n${more}`,
        overwrite: true,
      });
      expect(result).toMatchObject({ updated: 1, failed: 0 });
      const written = mocks.update.mock.calls[0][2];
      expect(written).toMatchObject({ name: "web", ip: "192.0.2.9" });
      expect(JSON.parse(written.sshOptions)).toEqual({ ipFamily: "ipv6" });
      expect(written).not.toHaveProperty("authType");
      expect(written).not.toHaveProperty("password");
      expect(written).not.toHaveProperty("folder");
    }
  });

  it("stores ProxyJump as the id of the imported jump host", async () => {
    mocks.create
      .mockResolvedValueOnce({ id: 41 })
      .mockResolvedValueOnce({ id: 42 });
    const result = await runSshConfigImport("u1", {
      content:
        "Host inner\n  HostName 192.0.2.20\n  User bob\n  ProxyJump bastion\n" +
        "Host bastion\n  HostName 192.0.2.10\n  User ops\n",
    });
    expect(result).toMatchObject({ success: 2, failed: 0 });
    expect(mocks.create.mock.calls[0][1].jumpHosts).toBeNull();
    expect(mocks.create.mock.calls[1][1].jumpHosts).toBe(
      JSON.stringify([{ hostId: 41 }]),
    );
  });

  it("resolves user@alias and :port hops and treats none as no jump", async () => {
    mocks.create
      .mockResolvedValueOnce({ id: 51 })
      .mockResolvedValueOnce({ id: 52 })
      .mockResolvedValueOnce({ id: 53 });
    const result = await runSshConfigImport("u1", {
      content:
        "Host bastion\n  HostName 192.0.2.10\n  User ops\n" +
        "Host inner\n  HostName 192.0.2.20\n  User bob\n  ProxyJump ops@bastion:2222\n" +
        "Host direct\n  HostName 192.0.2.30\n  User bob\n  ProxyJump none\n",
    });
    expect(result).toMatchObject({ success: 3, failed: 0, errors: [] });
    expect(mocks.create.mock.calls[1][1].jumpHosts).toBe(
      JSON.stringify([{ hostId: 51 }]),
    );
    expect(mocks.create.mock.calls[2][1].jumpHosts).toBeNull();
  });

  it("resolves a ProxyJump to a secondary alias of a multi-alias Host line", async () => {
    mocks.create
      .mockResolvedValueOnce({ id: 81 })
      .mockResolvedValueOnce({ id: 82 });
    const result = await runSshConfigImport("u1", {
      content:
        "Host inner\n  HostName 192.0.2.20\n  User bob\n  ProxyJump web.internal\n" +
        "Host web web.internal\n  HostName 192.0.2.10\n  User ops\n",
    });
    expect(result).toMatchObject({ success: 2, failed: 0, errors: [] });
    expect(mocks.create.mock.calls[0][1].name).toBe("web");
    expect(mocks.create.mock.calls[1][1].jumpHosts).toBe(
      JSON.stringify([{ hostId: 81 }]),
    );
  });

  it("adds a jump host the file has no Host for", async () => {
    mocks.create
      .mockResolvedValueOnce({ id: 61 })
      .mockResolvedValueOnce({ id: 62 });
    const result = await runSshConfigImport("u1", {
      content:
        "Host inner\n  HostName 192.0.2.20\n  User bob\n  ProxyJump elsewhere\n",
    });
    expect(result).toMatchObject({ success: 2, failed: 0, errors: [] });
    expect(mocks.create.mock.calls[0][1]).toMatchObject({
      name: "elsewhere",
      ip: "elsewhere",
      username: "",
    });
    expect(mocks.create.mock.calls[1][1].jumpHosts).toBe(
      JSON.stringify([{ hostId: 61 }]),
    );
  });

  it("imports a ProxyJump cycle without failing any host", async () => {
    mocks.create
      .mockResolvedValueOnce({ id: 71 })
      .mockResolvedValueOnce({ id: 72 });
    const result = await runSshConfigImport("u1", {
      content:
        "Host a\n  HostName 192.0.2.1\n  User u\n  ProxyJump b\n" +
        "Host b\n  HostName 192.0.2.2\n  User u\n  ProxyJump a\n",
    });
    expect(result).toMatchObject({ success: 2, failed: 0 });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/cycle/);
  });

  it("rejects empty content", async () => {
    await expect(
      runSshConfigImport("u1", { content: "  " }),
    ).rejects.toBeInstanceOf(ImportError);
  });
});

describe("runGraphImport", () => {
  const row = (name: string, ip: string, username = "u") => ({
    name,
    ip,
    port: 22,
    username,
    authType: "none",
  });

  it("flattens a chain of jumps and names failed hosts", async () => {
    mocks.create
      .mockResolvedValueOnce({ id: 1 })
      .mockResolvedValueOnce({ id: 2 })
      .mockResolvedValueOnce({ id: 3 });
    const result = await runGraphImport("u1", {
      hosts: [
        { row: row("inner", "192.0.2.3"), hops: [1] },
        { row: row("middle", "192.0.2.2"), hops: [2] },
        { row: row("edge", "192.0.2.1"), hops: [] },
        { row: row("nobody", "192.0.2.4", ""), hops: [] },
      ],
    });
    expect(result).toMatchObject({ success: 3, failed: 1 });
    expect(result.errors).toEqual([
      'Host "nobody": Username required for SSH connections',
    ]);
    expect(mocks.create.mock.calls[2][1]).toMatchObject({
      name: "inner",
      jumpHosts: JSON.stringify([{ hostId: 1 }, { hostId: 2 }]),
    });
  });

  it("jumps through a host the user already has", async () => {
    mocks.list.mockResolvedValue([
      { id: 9, name: "Bastion", ip: "198.51.100.1", port: 22, username: "ops" },
    ]);
    mocks.create.mockResolvedValueOnce({ id: 10 });
    const result = await runGraphImport("u1", {
      hosts: [
        { row: row("web", "192.0.2.3"), hops: [1] },
        { row: row("bastion", "198.51.100.1", ""), hops: [], implied: true },
      ],
    });
    mocks.list.mockResolvedValue([]);
    expect(result).toMatchObject({ success: 1, failed: 0, errors: [] });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create.mock.calls[0][1].jumpHosts).toBe(
      JSON.stringify([{ hostId: 9 }]),
    );
  });
});
