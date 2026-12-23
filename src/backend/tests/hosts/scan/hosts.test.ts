import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hosts: [] as Array<Record<string, unknown>>,
  settings: new Map<number, Record<string, Record<string, unknown>>>(),
  create: vi.fn(async (_input: object) => ({ id: 9 })),
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostRepository: () => ({
    listDecryptedByUserId: async () => mocks.hosts,
  }),
}));
vi.mock("../../../hosts/host-plugin-settings.js", () => ({
  loadHostPluginSettings: async () => mocks.settings,
}));
vi.mock("../../../hosts/host-writes.js", () => ({
  createHostWrites: () => ({ create: mocks.create }),
}));
vi.mock("../../../rbac/folder-access-inheritance.js", () => ({
  applyFolderAccessRules: vi.fn(async () => {}),
}));
vi.mock("../../../audit/audit-logger.js", () => ({
  logAudit: vi.fn(),
  getAuditUsername: async () => "alice",
}));

const { addFoundHosts, hostFromRow, scanRows } =
  await import("../../../hosts/scan/hosts.js");

const row = (address: string, ...ports: Array<[number, string | null]>) => ({
  address,
  name: null as string | null,
  ports: ports.map(([port, protocol]) => ({
    port,
    protocol: protocol as "ssh" | null,
    banner: null,
  })),
});

const options = {
  folder: "Lab",
  tags: ["found"],
  credentialId: null,
  credentialUsername: null,
  username: "",
};

beforeEach(() => {
  mocks.hosts = [
    { id: 1, name: "nas", ip: "10.0.0.1", port: 22, sshPort: 22 },
    { id: 2, name: "", ip: "pc.lan", port: 3389, sshPort: null },
  ];
  mocks.settings = new Map([
    [1, { "remote-desktop": { enableVnc: true, vncPort: 5901 } }],
  ]);
  mocks.create.mockClear();
});

describe("saved hosts", () => {
  it("matches by address or name and one of its ports, in address order", async () => {
    const named = { ...row("10.0.0.9", [3389, "rdp"]), name: "PC.lan" };
    const rows = await scanRows("u1", [
      named,
      row("10.0.0.10", [22, "ssh"]),
      row("10.0.0.1", [5901, "vnc"]),
    ]);
    expect(rows.map((r) => [r.address, r.saved?.id ?? null])).toEqual([
      ["10.0.0.1", 1],
      ["10.0.0.9", 2],
      ["10.0.0.10", null],
    ]);
  });

  it("does not match the same address on another port", async () => {
    const [found] = await scanRows("u1", [row("10.0.0.1", [2222, "ssh"])]);
    expect(found.saved).toBeNull();
  });
});

describe("new hosts", () => {
  it("is one host with every protocol, on the usual ports first", () => {
    expect(
      hostFromRow(
        row(
          "10.0.0.5",
          [2200, "ssh"],
          [22, "ssh"],
          [3389, "rdp"],
          [5901, "vnc"],
        ),
        options,
      ),
    ).toMatchObject({
      name: "10.0.0.5",
      ip: "10.0.0.5",
      port: 22,
      sshPort: 22,
      username: "root",
      authType: "none",
      connectionType: "ssh",
      folder: "Lab",
      tags: ["found"],
      pluginSettings: {
        "remote-desktop": {
          enableRdp: true,
          rdpPort: 3389,
          enableVnc: true,
          vncPort: 5901,
        },
      },
    });
  });

  it("uses the credential, and its own name unless one is typed", () => {
    const withCredential = {
      ...options,
      credentialId: 4,
      credentialUsername: "admin",
    };
    expect(
      hostFromRow(row("10.0.0.5", [22, "ssh"]), withCredential),
    ).toMatchObject({
      authType: "credential",
      credentialId: 4,
      username: "admin",
      overrideCredentialUsername: false,
    });
    expect(
      hostFromRow(row("10.0.0.5", [22, "ssh"]), {
        ...withCredential,
        username: "me",
      }),
    ).toMatchObject({ username: "me", overrideCredentialUsername: true });
  });

  it("makes a desktop host without SSH, and none for unknown ports", () => {
    expect(hostFromRow(row("10.0.0.5", [5900, "vnc"]), options)).toMatchObject({
      connectionType: "vnc",
      port: 5900,
      enableSsh: false,
    });
    expect(hostFromRow(row("10.0.0.5", [80, null]), options)).toBeNull();
  });

  it("skips saved and unknown machines and counts failures", async () => {
    mocks.create.mockRejectedValueOnce(new Error("locked"));
    const result = await addFoundHosts(
      "u1",
      [
        { ...row("10.0.0.5", [22, "ssh"]), saved: null },
        { ...row("10.0.0.6", [22, "ssh"]), saved: null },
        { ...row("10.0.0.7", [80, null]), saved: null },
        { ...row("10.0.0.1", [22, "ssh"]), saved: { id: 1, name: "nas" } },
      ],
      options,
    );
    expect(result).toEqual({ added: 1, skipped: 2, failed: 1 });
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });
});
