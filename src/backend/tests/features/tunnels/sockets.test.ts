import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createTunnelManager } from "../../../features/tunnels/manager.js";
import { tunnelListener } from "../../../features/tunnels/listener.js";
import { withSavedSockets } from "../../../features/tunnels/config.js";
import { serverTunnelName } from "../../../../types/tunnels/tunnel-naming.js";
import type { TunnelConfig } from "../../../features/tunnels/types.js";
import { host, manifest, startServer, withHosts } from "./helpers";

class FakeClient extends EventEmitter {
  forwardOut = vi.fn(
    (...args: [string, number, string, number, (e?: Error) => void]) =>
      args[4](),
  );
  forwardIn = vi.fn(
    (_h: string, port: number, cb: (e?: Error, p?: number) => void) =>
      cb(undefined, port),
  );
  unforwardIn = vi.fn();
  openssh_forwardInStreamLocal = vi.fn(
    (_path: string, cb: (e?: Error) => void) => cb(),
  );
  openssh_unforwardInStreamLocal = vi.fn();
  openssh_forwardOutStreamLocal = vi.fn(
    (_path: string, cb: (e: undefined, s: PassThrough) => void) =>
      cb(undefined, new PassThrough()),
  );
  end = vi.fn(() => this.emit("close"));
}

let manager: ReturnType<typeof createTunnelManager> | null = null;
afterEach(() => {
  manager?.dispose();
  manager = null;
});

function setup() {
  const client = new FakeClient();
  const mock = createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    actor: "user-1",
    sshClient: client,
  });
  withHosts(mock, {
    "user-1": [host(), host({ id: 9, name: "db", ip: "10.0.0.9" })],
  });
  manager = createTunnelManager(mock.ctx);
  return { client, manager };
}

function config(overrides: Partial<TunnelConfig> = {}): TunnelConfig {
  return {
    name: "t",
    mode: "local",
    bindHost: "127.0.0.1",
    sourceHostId: 7,
    tunnelIndex: 0,
    requestingUserId: "user-1",
    hostName: "web",
    sourceIP: "10.0.0.5",
    sourceSSHPort: 22,
    sourceUsername: "root",
    endpointHost: "127.0.0.1",
    sourcePort: 0,
    endpointPort: 0,
    maxRetries: 0,
    retryInterval: 0,
    autoStart: false,
    ...overrides,
  };
}

const connect = (overrides: Partial<TunnelConfig>) =>
  manager!.connect(config(overrides), 0, { throwOnError: true });

const start = async (overrides: Partial<TunnelConfig>) => {
  await manager!.start(config(overrides));
  await vi.waitFor(() =>
    expect(manager!.statuses.get("t")?.status).toBe("connected"),
  );
};

describe("sockets on the Termix server are refused", () => {
  it("never listens on one", async () => {
    const { client } = setup();
    await expect(
      connect({ listenSocket: "/run/termix.sock", endpointPort: 80 }),
    ).rejects.toThrow("only be on an SSH host");
    expect(client.openssh_forwardInStreamLocal).not.toHaveBeenCalled();
  });

  it("never sends to one", async () => {
    const { client } = setup();
    await expect(
      connect({
        mode: "remote",
        targetSocket: "/var/run/docker.sock",
        sourcePort: 9000,
      }),
    ).rejects.toThrow("only be on an SSH host");
    expect(client.forwardIn).not.toHaveBeenCalled();
  });
});

describe("sockets on SSH hosts", () => {
  it("sends a local forward to a socket on the host", async () => {
    const { client } = setup();
    const runtime = await connect({ targetSocket: "/var/run/docker.sock" });
    const net = await import("node:net");
    const socket = net.connect(runtime!.bindPort, "127.0.0.1");
    await vi.waitFor(() =>
      expect(client.openssh_forwardOutStreamLocal).toHaveBeenCalledWith(
        "/var/run/docker.sock",
        expect.any(Function),
      ),
    );
    expect(client.forwardOut).not.toHaveBeenCalled();
    socket.destroy();
  });

  it("listens on a socket on the host and unbinds it", async () => {
    const { client } = setup();
    const runtime = await connect({
      mode: "remote",
      listenSocket: "/tmp/app.sock",
      endpointPort: 80,
    });
    expect(client.openssh_forwardInStreamLocal).toHaveBeenCalledWith(
      "/tmp/app.sock",
      expect.any(Function),
    );
    expect(client.listenerCount("unix connection")).toBe(1);
    runtime!.close();
    expect(client.openssh_unforwardInStreamLocal).toHaveBeenCalled();
    expect(client.listenerCount("unix connection")).toBe(0);
  });

  it("takes sockets at both ends between two hosts", async () => {
    const { client } = setup();
    await connect({
      endpointHost: "db",
      endpointHostId: 9,
      endpointIP: "10.0.0.9",
      endpointSSHPort: 22,
      listenSocket: "/tmp/pg.sock",
      targetSocket: "/var/run/postgresql/.s.PGSQL.5432",
    });
    expect(client.openssh_forwardInStreamLocal).toHaveBeenCalled();
    const accept = vi.fn(() => new PassThrough());
    client.emit("unix connection", { socketPath: "/tmp/other.sock" }, accept);
    expect(accept).not.toHaveBeenCalled();
    client.emit("unix connection", { socketPath: "/tmp/pg.sock" }, accept);
    expect(client.openssh_forwardOutStreamLocal).toHaveBeenCalledWith(
      "/var/run/postgresql/.s.PGSQL.5432",
      expect.any(Function),
    );
  });
});

describe("a remote forward that ends on this server", () => {
  const arrive = async (bindHost: string, endpointPort: number) => {
    const { client } = setup();
    await connect({ mode: "remote", sourcePort: 9000, bindHost, endpointPort });
    const channel = new PassThrough();
    client.emit("tcp connection", { destPort: 9000 }, () => channel, vi.fn());
    return channel;
  };

  it("reaches a port here", async () => {
    const net = await import("node:net");
    const reached = vi.fn((socket: { destroy: () => void }) =>
      socket.destroy(),
    );
    const target = net.createServer(reached);
    await new Promise<void>((done) => target.listen(0, "127.0.0.1", done));
    await arrive("localhost", (target.address() as { port: number }).port);
    await vi.waitFor(() => expect(reached).toHaveBeenCalled());
    target.close();
  });

  it("never dials the cloud's metadata service", async () => {
    const net = await import("node:net");
    const dial = vi.spyOn(net.Socket.prototype, "connect");
    const channel = await arrive("169.254.169.254", 80);
    await vi.waitFor(() => expect(channel.destroyed).toBe(true));
    expect(dial).not.toHaveBeenCalled();
    dial.mockRestore();
  });
});

describe("where a tunnel listens", () => {
  it("is known only while it is connected", async () => {
    setup();
    await start({ endpointPort: 80 });
    const listener = tunnelListener(manager!, "t");
    expect(listener).toMatchObject({
      on: "server",
      hostId: 7,
      address: "127.0.0.1",
    });
    await manager!.stop("t");
    expect(tunnelListener(manager!, "t")).toBeNull();
  });

  it("is on the host for a remote forward", async () => {
    setup();
    await start({ mode: "remote", sourcePort: 9000, endpointPort: 80 });
    expect(tunnelListener(manager!, "t")).toMatchObject({
      on: "host",
      hostId: 7,
      port: 9000,
    });
  });

  it("is nowhere for a socket", async () => {
    setup();
    await start({
      mode: "remote",
      listenSocket: "/tmp/a.sock",
      endpointPort: 80,
    });
    expect(tunnelListener(manager!, "t")).toBeNull();
  });
});

describe("saved tunnels with sockets", () => {
  it("keeps the paths and refuses bad ones", async () => {
    const server = await startServer();
    server.db.sqlite.exec("INSERT INTO ssh_data (id) VALUES (7)");
    const save = (connection: object) =>
      server.request("PUT", "/saved/7", {
        body: { connections: [{ mode: "local", ...connection }] },
      });
    const good = {
      sourcePort: 2375,
      endpointPort: 0,
      targetSocket: "/var/run/docker.sock",
    };
    expect((await save(good)).status).toBe(200);
    const saved = await server.request("GET", "/saved");
    expect(saved.body[0].connections[0]).toMatchObject(good);
    expect((await save({ ...good, targetSocket: "docker.sock" })).status).toBe(
      400,
    );
    expect((await save({ ...good, mode: "dynamic" })).status).toBe(400);
    await server.close();
  });

  it("answers 404 for a web question about someone else's tunnel", async () => {
    const server = await startServer();
    const answer = await server.request("POST", "/web-target", {
      user: "user-2",
      body: { tunnelName: "7::0::web::80::::80" },
    });
    expect(answer.status).toBe(404);
    await server.close();
  });
});

describe("a connect request from an app that predates sockets", () => {
  const saved = {
    scope: "s2s" as const,
    mode: "local" as const,
    sourcePort: 2375,
    endpointHost: "",
    endpointPort: 0,
    targetSocket: "/var/run/docker.sock",
    maxRetries: 3,
    retryInterval: 10,
    autoStart: false,
  };
  const request = {
    name: serverTunnelName(host(), 0, saved),
    sourceHostId: host().id,
    tunnelIndex: 0,
    sourcePort: 2375,
    endpointHost: "",
    endpointPort: 0,
    maxRetries: 3,
    retryInterval: 10,
    autoStart: false,
  };

  it("takes the socket from the saved tunnel it names", () => {
    expect(withSavedSockets(host(), request, saved).targetSocket).toBe(
      "/var/run/docker.sock",
    );
  });

  it("leaves a request for another tunnel, or with its own fields, alone", () => {
    const other = { ...request, name: "other" };
    expect(withSavedSockets(host(), other, saved)).toBe(other);
    const own = { ...request, targetSocket: "" };
    expect(withSavedSockets(host(), own, saved)).toBe(own);
    expect(withSavedSockets(host(), request, undefined)).toBe(request);
  });
});
