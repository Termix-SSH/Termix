import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  hosts: [] as Record<string, unknown>[],
  credentials: [] as Record<string, unknown>[],
  resolve: vi.fn(),
  reveal: true,
}));

vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostResolutionRepository: () => ({
    findHostsByUserId: async () => state.hosts,
    findHostByIdForUser: async (id: number) =>
      state.hosts.find((host) => host.id === id) ?? null,
  }),
  createCurrentCredentialRepository: () => ({
    listDecryptedByUserId: async () => state.credentials,
  }),
}));
vi.mock("../../../hosts/host-normalizers.js", () => ({
  hostTerminalExport: () => ({ terminalConfig: null, sshOptions: null }),
}));
vi.mock("../../../hosts/host-plugin-settings.js", () => ({
  loadHostPluginSettings: async () => new Map(),
}));
vi.mock("../../../hosts/protocol-auth/logins.js", () => ({
  listProtocolLoginsForHosts: async () =>
    new Map([[1, [{ protocol: "rdp", credentialId: 4 }]]]),
}));
vi.mock("../../../hosts/protocol-auth/protocol-auth.js", () => ({
  toPortableLogins: () => ({
    rdp: {
      authType: "credential",
      credentialId: 4,
      username: "bob",
      password: "rdp-secret",
      fields: { domain: "corp", token: "t" },
    },
  }),
}));
vi.mock("../../../hosts/protocol-auth/registry.js", () => ({
  findHostProtocol: () => ({
    credentialFields: [{ key: "token", secret: true }, { key: "domain" }],
  }),
}));
vi.mock("../../../hosts/usable-credential.js", () => ({
  canRevealCredential: async () => state.reveal,
  findUsableCredentials: async (ids: number[]) =>
    new Map(
      ids.map((id) => [
        id,
        {
          id,
          name: `login-${id}`,
          userId: "someone-else",
          password: `saved-${id}`,
        },
      ]),
    ),
}));
vi.mock("../../../hosts/resolve-host-credentials.js", () => ({
  resolveHostCredentials: state.resolve,
}));

import { exportAllHosts } from "../../../hosts/import/host-export.js";

const sshHost = {
  id: 1,
  connectionType: "ssh",
  name: "web",
  ip: "192.0.2.1",
  port: 22,
  username: "alice",
  password: "pw",
  key: "KEY",
  keyPassword: "kp",
  sudoPassword: "sp",
  socks5Password: "s5",
  authType: "credential",
  credentialId: 7,
  folder: "Prod",
  tags: "a,b",
  jumpHosts: JSON.stringify([{ hostId: 2 }]),
  forceKeyboardInteractive: "true",
};

beforeEach(() => {
  state.hosts = [{ ...sshHost }];
  state.credentials = [
    { id: 7, name: "deploy", authType: "key", username: "alice", tags: "x" },
  ];
  state.resolve.mockReset().mockImplementation(async (host) => ({
    ...host,
    password: "resolved-pw",
    key: "RESOLVED-KEY",
  }));
});

describe("exportAllHosts", () => {
  it.each([
    ["rdp", 3389, false],
    ["rdp", 3389, true],
    ["vnc", 5900, false],
    ["vnc", 5900, true],
  ])(
    "preserves the separate SSH port for %s hosts (port: %s, share mode: %s)",
    async (connectionType, port, shareMode) => {
      state.hosts = [
        { ...sshHost, connectionType, port, enableSsh: true, sshPort: 2222 },
      ];
      const result = JSON.parse(
        JSON.stringify(await exportAllHosts("u1", shareMode)),
      );
      expect(result.hosts[0]).toMatchObject({ port, sshPort: 2222 });
    },
  );

  it.each([
    ["ssh", false, false],
    ["ssh", false, true],
    ["rdp", true, false],
    ["rdp", true, true],
  ])(
    "preserves the SSH setting for %s hosts (enableSsh: %s, share mode: %s)",
    async (connectionType, enableSsh, shareMode) => {
      state.hosts = [{ ...sshHost, connectionType, enableSsh }];
      const result = JSON.parse(
        JSON.stringify(await exportAllHosts("u1", shareMode)),
      );
      expect(result.hosts[0]).toHaveProperty("enableSsh", enableSsh);
    },
  );

  it.each([
    ["ssh", false],
    ["ssh", true],
    ["rdp", false],
    ["rdp", true],
  ])(
    "preserves status checks for %s hosts (share mode: %s)",
    async (connectionType, shareMode) => {
      state.hosts = [
        {
          ...sshHost,
          connectionType,
          statusCheckEnabled: false,
          statusCheckInterval: 120,
        },
        {
          ...sshHost,
          id: 2,
          connectionType,
          statusCheckEnabled: true,
          statusCheckInterval: null,
        },
      ];
      const result = JSON.parse(
        JSON.stringify(await exportAllHosts("u1", shareMode)),
      );
      expect(result.hosts[0]).toMatchObject({
        statusCheckEnabled: false,
        statusCheckInterval: 120,
      });
      expect(result.hosts[1]).toMatchObject({
        statusCheckEnabled: true,
        statusCheckInterval: null,
      });
    },
  );

  it("carries the careful mark", async () => {
    state.hosts = [{ ...sshHost, careful: true }];
    const result = await exportAllHosts("u1", false);
    expect(result.hosts[0]).toMatchObject({ careful: true });
  });

  it("includes decrypted secrets without share mode", async () => {
    const result = await exportAllHosts("u1", false);
    expect(result.credentials).toBeUndefined();
    expect(result.hosts[0]).toMatchObject({
      exportId: 1,
      password: "resolved-pw",
      key: "RESOLVED-KEY",
      sudoPassword: "sp",
      credentialId: 7,
      tags: ["a", "b"],
      jumpHosts: [{ hostId: 2 }],
      forceKeyboardInteractive: true,
    });
    expect(state.resolve).toHaveBeenCalled();
  });

  it("GHSA-w53f-cpmg-pxvx keeps a use level credential by reference", async () => {
    state.reveal = false;
    try {
      const result = await exportAllHosts("u1", false);
      expect(state.resolve).not.toHaveBeenCalled();
      expect(JSON.stringify(result.hosts)).not.toContain("RESOLVED-KEY");
      expect(result.hosts[0]).toMatchObject({ credentialId: 7 });
    } finally {
      state.reveal = true;
    }
  });

  it("names the saved logins, so another server does not go by number", async () => {
    const result = await exportAllHosts("u1", false);
    expect(result.hosts[0]).toMatchObject({
      credentialAlias: "login-7",
      protocolAuth: {
        rdp: { credentialAlias: "login-4", password: "saved-4" },
      },
    });
  });

  it("leaves out every secret and credential id in share mode", async () => {
    const result = await exportAllHosts("u1", true);
    const [host] = result.hosts;
    expect(state.resolve).not.toHaveBeenCalled();
    expect(host).toMatchObject({
      password: null,
      key: null,
      keyPassword: null,
      sudoPassword: null,
      socks5Password: null,
      credentialAlias: "deploy",
    });
    expect(host).not.toHaveProperty("credentialId");
    expect(result.credentials).toEqual([
      expect.objectContaining({ alias: "deploy", authType: "key" }),
    ]);
    expect(JSON.stringify(result)).not.toMatch(/rdp-secret|"t"/);
    expect(host.protocolAuth).toMatchObject({
      rdp: {
        authType: "direct",
        credentialId: null,
        password: null,
        fields: { domain: "corp" },
      },
    });
    expect(result.version).toBe("1");
  });

  it("exports a remote desktop host without SSH fields", async () => {
    state.hosts = [{ ...sshHost, connectionType: "rdp" }];
    const result = await exportAllHosts("u1", false);
    expect(result.hosts[0]).not.toHaveProperty("authType");
    expect(result.hosts[0]).toHaveProperty("protocolAuth");
  });
});

describe("exportAllHosts sub-hosts", () => {
  it.each(["ssh", "rdp"])(
    "keeps the parent host of a %s sub-host",
    async (connectionType) => {
      state.hosts = [
        { ...sshHost, parentHostId: null },
        { ...sshHost, id: 2, connectionType, folder: null, parentHostId: 1 },
      ];
      const result = await exportAllHosts("u1", false);
      expect(result.hosts[0]).toHaveProperty("parentHostId", null);
      expect(result.hosts[1]).toMatchObject({ exportId: 2, parentHostId: 1 });
    },
  );
});

describe("exportAllHosts with hostIds", () => {
  it("exports only the asked hosts the user owns", async () => {
    state.hosts = [
      { ...sshHost, id: 1 },
      { ...sshHost, id: 2 },
    ];
    const result = await exportAllHosts("u1", false, [2, 99]);
    expect(result.hosts.map((host) => host.exportId)).toEqual([2]);
  });

  it("returns nothing for an id the user does not own", async () => {
    const result = await exportAllHosts("u1", false, [99]);
    expect(result.hosts).toEqual([]);
  });
});
