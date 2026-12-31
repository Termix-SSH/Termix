import net, { type AddressInfo, type Socket } from "node:net";
import os from "node:os";
import { Client } from "ssh2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import type { SshConnectHost } from "../../../hosts/connect/types.js";

const state = vi.hoisted(() => ({
  hosts: new Map<number, Record<string, unknown>>(),
  changedKey: new Set<number>(),
  /** What the owner of a shared host passes on, checked in its own test. */
  lent: null as { ownerId: string; hostIds: Set<number> } | null,
}));

vi.mock("../../../hosts/host-resolver.js", () => ({
  resolveHostById: async (id: number, userId: string) => {
    const host = state.hosts.get(id);
    return host && (!host.only || host.only === userId) ? host : null;
  },
}));
vi.mock("../../../hosts/lent-jump-hosts.js", () => ({
  lentJumpHosts: async () => state.lent,
}));
vi.mock("../../../hosts/host-key-verifier.js", () => ({
  SSHHostKeyVerifier: {
    preloadHostData: async () => null,
    createHostVerifier:
      async ({ hostId }: { hostId: number }) =>
      (_key: Buffer, verify: (ok: boolean) => void) =>
        verify(!state.changedKey.has(hostId)),
  },
}));
vi.mock("../../../sync/withheld-login.js", () => ({
  sharedLoginWithheld: async () => false,
  WITHHELD_LOGIN_MESSAGE: "",
}));

const { connectHost } = await import("../../../hosts/connect/connect-host.js");
const { closeClient } = await import("../../../hosts/close-client.js");
const { forwardThrough, routeDirect } =
  await import("../../../hosts/ssh-dial.js");

const servers: LocalSshServer[] = [];
const plain: net.Server[] = [];

async function sshServer(options?: { code?: string }): Promise<LocalSshServer> {
  const server = await startLocalSshServer(os.tmpdir(), options);
  servers.push(server);
  return server;
}

/** A TCP server that takes connections and says nothing. */
async function tcpServer(
  onSocket: (socket: Socket) => void = () => {},
  allowHalfOpen = false,
): Promise<number> {
  const server = net.createServer({ allowHalfOpen }, (socket) => {
    socket.on("error", () => {});
    onSocket(socket);
  });
  plain.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return (server.address() as AddressInfo).port;
}

/** A port nothing listens on. */
async function deadPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

function host(id: number, port: number, extra = {}): SshConnectHost {
  return {
    id,
    ip: "127.0.0.1",
    port,
    username: "web",
    userId: "u1",
    authType: "password",
    password: "secret",
    ...extra,
  };
}

function hop(id: number, port: number, extra = {}): { hostId: number } {
  state.hosts.set(id, host(id, port, extra) as never);
  return { hostId: id };
}

const options = { userId: "u1", purpose: "test" };
const allClosed = () =>
  vi.waitFor(() =>
    expect(servers.map((server) => server.connections())).toEqual(
      servers.map(() => 0),
    ),
  );

beforeEach(() => {
  state.hosts.clear();
  state.changedKey.clear();
  state.lent = null;
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  for (const server of plain.splice(0)) server.close();
});

describe("a chain of jump hosts", () => {
  it("goes through three hops and closes them all", async () => {
    const [a, b, c, target] = await Promise.all([
      sshServer(),
      sshServer(),
      sshServer(),
      sshServer(),
    ]);
    const connection = await connectHost(
      host(9, target.port, {
        jumpHosts: [hop(1, a.port), hop(2, b.port), hop(3, c.port)],
      }),
      options,
    );
    expect(servers.map((server) => server.connections())).toEqual([1, 1, 1, 1]);
    connection.dispose();
    await allClosed();
  });

  it("closes the chain when any hop drops", async () => {
    const [a, b, target] = await Promise.all([
      sshServer(),
      sshServer(),
      sshServer(),
    ]);
    const connection = await connectHost(
      host(9, target.port, { jumpHosts: [hop(1, a.port), hop(2, b.port)] }),
      options,
    );
    const closed = new Promise((done) => connection.client.once("close", done));
    a.drop();
    await closed;
    await allClosed();
  });

  it("names the hop that is down and frees the ones before it", async () => {
    const a = await sshServer();
    const target = await sshServer();
    await expect(
      connectHost(
        host(9, target.port, {
          jumpHosts: [hop(1, a.port), hop(2, await deadPort())],
        }),
        options,
      ),
    ).rejects.toMatchObject({
      name: "JumpHostChainError",
      hopIndex: 1,
      message: expect.stringMatching(/^Jump host 2\/2: /),
    });
    await allClosed();
  });

  it("frees the chain when the last hop can't reach the host", async () => {
    const a = await sshServer();
    a.faults.forward = "refuse";
    await expect(
      connectHost(host(9, 22, { jumpHosts: [hop(1, a.port)] }), options),
    ).rejects.toThrow(/Failed to forward through jump host/);
    await allClosed();
  });

  it("stops at a hop whose host key changed", async () => {
    const [a, b] = await Promise.all([sshServer(), sshServer()]);
    state.changedKey.add(2);
    await expect(
      connectHost(
        host(9, 22, { jumpHosts: [hop(1, a.port), hop(2, b.port)] }),
        options,
      ),
    ).rejects.toMatchObject({ hopIndex: 1 });
    await allClosed();
  });

  it("keeps the code of what went wrong at a hop", async () => {
    await expect(
      connectHost(
        host(9, 22, { jumpHosts: [hop(1, await deadPort())] }),
        options,
      ),
    ).rejects.toMatchObject({
      code: "ECONNREFUSED",
      message: expect.stringMatching(/^Jump host 1\/1: .*ECONNREFUSED/),
    });
  });

  it("ends on the signal while a hop says nothing, and frees all", async () => {
    const a = await sshServer();
    const open = new Set<Socket>();
    const silent = await tcpServer((socket) => {
      open.add(socket);
      socket.resume();
      socket.on("close", () => open.delete(socket));
    });
    const giveUp = new AbortController();
    const connecting = connectHost(
      host(9, 22, { jumpHosts: [hop(1, a.port), hop(2, silent)] }),
      { ...options, signal: giveUp.signal },
    );
    await vi.waitFor(() => expect(open.size).toBe(1));
    giveUp.abort(new Error("too slow"));
    await expect(connecting).rejects.toThrow("too slow");
    await allClosed();
    await vi.waitFor(() => expect(open.size).toBe(0));
  });

  it("ends on the signal while the host itself says nothing", async () => {
    const a = await sshServer();
    const open = new Set<Socket>();
    const silent = await tcpServer((socket) => {
      open.add(socket);
      socket.resume();
      socket.on("close", () => open.delete(socket));
    });
    const giveUp = new AbortController();
    const connecting = connectHost(
      host(9, silent, { jumpHosts: [hop(1, a.port)] }),
      { ...options, signal: giveUp.signal },
    );
    await vi.waitFor(() => expect(open.size).toBe(1));
    giveUp.abort(new Error("too slow"));
    await expect(connecting).rejects.toThrow("too slow");
    await allClosed();
    await vi.waitFor(() => expect(open.size).toBe(0));
  });

  it("ends on the signal while the last hop does not forward", async () => {
    const a = await sshServer();
    a.faults.forward = "silent";
    const giveUp = new AbortController();
    const connecting = connectHost(
      host(9, 22, { jumpHosts: [hop(1, a.port)] }),
      { ...options, signal: giveUp.signal },
    );
    await vi.waitFor(() => expect(a.connections()).toBe(1));
    giveUp.abort(new Error("too slow"));
    await expect(connecting).rejects.toThrow("too slow");
    await allClosed();
  });

  it("opens nothing once the signal has fired", async () => {
    const a = await sshServer();
    await expect(
      connectHost(host(9, 22, { jumpHosts: [hop(1, a.port)] }), {
        ...options,
        signal: AbortSignal.abort(new Error("too slow")),
      }),
    ).rejects.toThrow("too slow");
    expect(a.connections()).toBe(0);
  });

  it("asks for the code of a hop, and says which one asks", async () => {
    const [a, b, target] = await Promise.all([
      sshServer(),
      sshServer({ code: "123456" }),
      sshServer(),
    ]);
    const ask = vi.fn().mockResolvedValue("123456");
    const connection = await connectHost(
      host(9, target.port, { jumpHosts: [hop(1, a.port), hop(2, b.port)] }),
      { ...options, prompt: { ask } },
    );
    expect(ask).toHaveBeenCalledOnce();
    expect(ask.mock.calls[0][0].prompt).toMatch(/^Jump host 2\/2/);
    connection.dispose();
  });

  it("knocks on the first hop and says why its proxy failed", async () => {
    const knocked = vi.fn();
    const [a, target] = await Promise.all([sshServer(), sshServer()]);
    const knockPort = await tcpServer(knocked);
    const connection = await connectHost(
      host(9, target.port, {
        jumpHosts: [
          hop(1, a.port, {
            portKnockSequence: [{ port: knockPort, delay: 0 }],
          }),
        ],
      }),
      options,
    );
    connection.dispose();
    await vi.waitFor(() => expect(knocked).toHaveBeenCalledOnce());

    const proxied = hop(2, a.port, {
      useSocks5: true,
      socks5Host: "127.0.0.1",
      socks5Port: await deadPort(),
    });
    await expect(
      connectHost(host(9, 22, { jumpHosts: [proxied] }), options),
    ).rejects.toThrow(/Proxy connection failed: .*ECONNREFUSED/);
  });
});

describe("a jump host the person can't see", () => {
  const visitor = { userId: "u2", purpose: "test" };
  const hidden = { only: "u1", name: "secret-hop", username: "hop-user" };
  const failure = (port: number, extra = {}) =>
    connectHost(
      host(9, 22, { jumpHosts: [hop(1, port, { ...hidden, ...extra })] }),
      visitor,
    ).then(
      () => "connected",
      (error: Error) => error.message,
    );

  it("is used with the owner's login", async () => {
    const [a, target] = await Promise.all([sshServer(), sshServer()]);
    state.lent = { ownerId: "u1", hostIds: new Set([1]) };
    const connection = await connectHost(
      host(9, target.port, { jumpHosts: [hop(1, a.port, hidden)] }),
      visitor,
    );
    expect(servers.map((server) => server.connections())).toEqual([1, 1]);
    connection.dispose();
    await allClosed();
  });

  it("is not used when it isn't lent", async () => {
    const a = await sshServer();
    const message = "Jump host 1 of 1 was not found, or you can't use it";
    expect(await failure(a.port)).toBe(message);
    state.lent = { ownerId: "u1", hostIds: new Set([2]) };
    expect(await failure(a.port)).toBe(message);
  });

  it("is not used with a personal sign-in of the owner", async () => {
    state.lent = { ownerId: "u1", hostIds: new Set([1]) };
    expect(await failure(22, { authType: "opkssh" })).toBe(
      "Jump host 1 of 1 was not found, or you can't use it",
    );
  });

  it("says nothing about itself when it is down", async () => {
    state.lent = { ownerId: "u1", hostIds: new Set([1]) };
    expect(await failure(await deadPort())).toBe(
      "Could not connect through jump host 1 of 1. Ask the owner of this host to check it.",
    );
  });
});

describe("a stream through a jump host", () => {
  async function jumpClient(server: LocalSshServer): Promise<Client> {
    const { client } = await connectHost(host(1, server.port), options);
    return client;
  }

  it("gives up on a hop that never answers", async () => {
    const a = await sshServer();
    a.faults.forward = "silent";
    const client = await jumpClient(a);
    await expect(forwardThrough(client, "127.0.0.1", 22, 50)).rejects.toThrow(
      /no answer/,
    );
    client.end();
  });

  it("fails when the hop closes while it waits", async () => {
    const a = await sshServer();
    a.faults.forward = "silent";
    const client = await jumpClient(a);
    const waiting = forwardThrough(client, "127.0.0.1", 22);
    a.drop();
    await expect(waiting).rejects.toThrow();
  });

  it("asks for an IPv6 address without its brackets", async () => {
    const forwardOut = vi.fn();
    const client = Object.assign(new Client(), { forwardOut });
    void forwardThrough(client, "[::1]", 22, 1).catch(() => {});
    expect(forwardOut.mock.calls[0][2]).toBe("::1");
  });
});

describe("a host with several addresses", () => {
  it("moves on to the next address when one is dead", async () => {
    const server = await sshServer();
    const connection = await connectHost(host(1, server.port), {
      ...options,
      transport: { addresses: ["127.0.0.2", "127.0.0.1"] },
    });
    expect(connection.config.host).toBe("127.0.0.1");
    connection.dispose();
    await allClosed();
  });

  it("says why the first one failed when all are dead", async () => {
    const port = await deadPort();
    await expect(
      routeDirect(
        {},
        { ip: "box", port, addresses: ["127.0.0.1", "127.0.0.2"] },
      ),
    ).rejects.toThrow(`connect ECONNREFUSED 127.0.0.1:${port}`);
  });
});

describe("closing", () => {
  it("drops the stream when ssh2 refuses the settings", async () => {
    const sock = net.connect(await tcpServer(), "127.0.0.1");
    await expect(
      connectHost(host(1, 22), {
        ...options,
        sock,
        overrides: { algorithms: { cipher: ["nonsense" as never] } },
      }),
    ).rejects.toThrow(/Unsupported algorithm/);
    expect(sock.destroyed).toBe(true);
  });

  it("does not wait for a server that never hangs up", async () => {
    const sock = net.connect(await tcpServer(() => {}, true), "127.0.0.1");
    await new Promise((done) => sock.once("connect", done));
    const client = { _sock: sock, end: () => sock.end() };
    closeClient(client as unknown as Client, 20);
    await new Promise((done) => sock.once("close", done));
    expect(sock.destroyed).toBe(true);
  });
});
