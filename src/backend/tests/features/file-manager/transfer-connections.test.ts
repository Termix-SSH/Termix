import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OwnedSessions } from "../../../features/file-manager/owned-sessions.js";
import type { SSHSession } from "../../../features/file-manager/session.js";
import { createTransferConnections } from "../../../features/file-manager/transfer-connections.js";

const HOST = { id: 5, ip: "10.0.0.5", port: 22, username: "root" };

function setup() {
  const client = Object.assign(new EventEmitter(), { end: vi.fn() });
  const ssh = {
    resolveHost: vi.fn(async () => HOST as unknown),
    connect: vi.fn(async () => ({ client })),
  };
  const hosts = { checkAccess: vi.fn(async () => ({ hasAccess: true })) };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const sshSessions = new OwnedSessions<SSHSession>();
  sshSessions.set("browse", {
    isConnected: true,
    userId: "u",
    hostId: 5,
    username: "root",
  } as SSHSession & { userId: string });
  const ctx = {
    ssh,
    hosts,
    log,
    asUser: (_id: string, fn: () => unknown) => fn(),
  };
  const transfers = createTransferConnections(ctx as never, { sshSessions });
  const open = () =>
    transfers.openDedicatedTransferSession("browse", "x:src", "u", "x");
  return { client, ssh, hosts, sshSessions, open, transfers };
}

describe("openDedicatedTransferSession", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });

  it("reads the login once for a session every file asks for", async () => {
    const first = await t.open();
    for (let i = 0; i < 20; i++) expect(await t.open()).toBe(first);
    expect(t.ssh.resolveHost).toHaveBeenCalledTimes(1);
    expect(t.ssh.connect).toHaveBeenCalledTimes(1);
  });

  it("stops an open session once the user may not use the host", async () => {
    await t.open();
    t.hosts.checkAccess.mockResolvedValue({ hasAccess: false });
    await expect(t.open()).rejects.toThrow("Host not found");
    expect(t.hosts.checkAccess).toHaveBeenLastCalledWith(5, "connect");
  });

  it("connects again after the link dropped", async () => {
    await t.open();
    t.client.emit("close");
    expect(t.sshSessions.get("u", "x:src")).toBeUndefined();
    await t.open();
    expect(t.ssh.resolveHost).toHaveBeenCalledTimes(2);
    expect(t.ssh.connect).toHaveBeenCalledTimes(2);
  });

  it("refuses a host the user can't resolve", async () => {
    t.ssh.resolveHost.mockResolvedValue(null);
    await expect(t.open()).rejects.toThrow("Host not found");
    expect(t.ssh.connect).not.toHaveBeenCalled();
  });
});
