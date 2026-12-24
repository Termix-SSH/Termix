import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  connect: vi.fn(async () => ({})),
  exec: vi.fn(async () => ({ stdout: "", stderr: "", code: 0 })),
  withConnection: vi.fn(async () => undefined),
  jumpChain: vi.fn(async () => null),
  dropPooled: vi.fn(),
  resolveHost: vi.fn(),
  prepare: vi.fn(async () => ({})),
  openTransport: vi.fn(async () => undefined),
  startInteraction: vi.fn(async () => undefined),
  cancelInteraction: vi.fn(async () => undefined),
}));

vi.mock("../../hosts/connect/connections.js", () => ({
  createHostConnections: () => calls,
  sshAuthTypes: {},
}));
vi.mock("../../hosts/connect/transport-providers.js", () => ({
  provideSshTransport: vi.fn(() => () => undefined),
}));

const { createFeatureSsh } = await import("../../features/ssh.js");
const { runAsActor } = await import("../../plugins/actor.js");
const { DisposableBag } = await import("../../plugins/disposables.js");

const audit = vi.fn(async () => undefined);
const ssh = createFeatureSsh("docker", new DisposableBag("docker"), audit);
const as = <T>(userId: string, fn: () => Promise<T>) =>
  runAsActor(userId, "request", fn);

beforeEach(() => {
  vi.clearAllMocks();
  calls.resolveHost.mockImplementation(async (id: number, userId: string) => ({
    id,
    userId,
    ip: "10.0.0.5",
    port: 22,
    username: "root",
    password: "login-pass",
    sudoPassword: "sudo-pass",
  }));
});

describe("a feature's SSH", () => {
  it("runs as the acting user and needs one", async () => {
    await as("alice", () => ssh.exec(5, "uptime"));
    expect(calls.exec).toHaveBeenCalledWith(
      { host: 5, userId: "alice" },
      "uptime",
      undefined,
    );
    await expect(ssh.exec(5, "uptime")).rejects.toThrow("acting user");
    await expect(ssh.resolveHost(5)).rejects.toThrow("acting user");
    await expect(ssh.jumpChain([{ hostId: 1 }])).rejects.toThrow("acting user");
  });

  it("gets the whole host, sudo password too, and says so in the audit log", async () => {
    const host = await as("alice", () => ssh.resolveHost(5));
    expect(host).toMatchObject({ sudoPassword: "sudo-pass" });
    expect(audit).toHaveBeenCalledWith("credentials_read", "host 5", {
      success: true,
    });
  });

  it("writes no audit row for a host the user can't reach", async () => {
    calls.resolveHost.mockResolvedValue(null);
    expect(await as("alice", () => ssh.resolveHost(5))).toBeNull();
    expect(audit).not.toHaveBeenCalled();
  });

  it("keeps the user of a resolved host for work with no actor", async () => {
    const host = await as("alice", () => ssh.resolveHost(5));
    await ssh.connect(host!);
    expect(calls.connect).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "alice", savedId: 5 }),
      undefined,
    );
  });

  it("uses a changed copy of a resolved host as it is", async () => {
    const host = await as("alice", () => ssh.resolveHost(5));
    const copy = { ...host!, username: "deploy" };
    await as("alice", () => ssh.connect(copy));
    const [target] = calls.connect.mock.calls[0] as unknown as [
      { host: { username: string }; savedId?: number },
    ];
    expect(target.host.username).toBe("deploy");
    expect(target.savedId).toBe(5);
  });

  it("never sends the mark on a resolved host to the browser", async () => {
    const host = await as("alice", () => ssh.resolveHost(5));
    expect(JSON.stringify(host)).not.toContain("resolvedFor");
  });

  it("ignores a userId on a host the feature put together", async () => {
    const typed = { id: 0, ip: "10.0.0.9", port: 22, userId: "bob" };
    await as("alice", () => ssh.connect(typed as never));
    expect(calls.connect).toHaveBeenCalledWith(
      { host: { ...typed, userId: "alice" }, userId: "alice" },
      undefined,
    );
    await expect((async () => ssh.connect(typed as never))()).rejects.toThrow(
      "acting user",
    );
  });

  it("passes the acting user to browser sign-ins and transports", async () => {
    const host = await as("alice", () => ssh.resolveHost(5));
    await as("bob", async () => {
      await ssh.startInteraction("opkssh", { hostId: 5 } as never);
      await ssh.cancelInteraction("opkssh", { hostId: 5 });
      await ssh.prepare(host!, {} as never);
      await ssh.openTransport(host!, {} as never);
      await ssh.withConnection(host!, { pool: "docker" }, async () => 1);
    });
    expect(calls.startInteraction.mock.calls[0]).toContain("bob");
    expect(calls.cancelInteraction.mock.calls[0]).toContain("bob");
    for (const call of [
      calls.prepare,
      calls.openTransport,
      calls.withConnection,
    ]) {
      expect((call.mock.calls[0] as unknown[])[0]).toMatchObject({
        userId: "bob",
      });
    }
  });
});
