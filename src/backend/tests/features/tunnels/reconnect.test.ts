import os from "node:os";
import net, { type AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createTunnelManager } from "../../../features/tunnels/manager.js";
import { retryPause } from "../../../features/tunnels/retry.js";
import type { TunnelConfig } from "../../../features/tunnels/types.js";
import {
  dialHost,
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import { host, manifest, withHosts } from "./helpers";

/** Real tunnels over a real SSH server: drops, restarts and busy listeners. */

let manager: ReturnType<typeof createTunnelManager> | null = null;
let ssh: LocalSshServer | null = null;
const servers: net.Server[] = [];
const clients: unknown[] = [];
let notify: ReturnType<typeof vi.fn>;

afterEach(async () => {
  manager?.dispose();
  manager = null;
  await ssh?.close();
  ssh = null;
  for (const server of servers.splice(0)) server.close();
  clients.length = 0;
});

async function listen(server: net.Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return (server.address() as AddressInfo).port;
}

async function freePort(): Promise<number> {
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise<void>((done) => probe.close(() => done()));
  return port;
}

/** Answers once the client is done sending, then closes. */
function answeringServer(): net.Server {
  return net.createServer({ allowHalfOpen: true }, (socket) => {
    let got = "";
    socket.on("error", () => {});
    socket.on("data", (chunk) => (got += chunk));
    socket.on("end", () => socket.end(`got ${got}`));
  });
}

/** Sends, says it is done, and reads what comes back. */
function exchange(port: number, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    let got = "";
    socket.on("data", (chunk) => (got += chunk));
    socket.on("end", () => resolve(got));
    socket.on("error", reject);
    socket.end(text);
  });
}

async function setup(): Promise<TunnelConfig> {
  ssh = await startLocalSshServer(os.tmpdir());
  const mock = createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    actor: "user-1",
  });
  const sshPort = ssh.port;
  withHosts(mock, { "user-1": [host()] });
  mock.ctx.ssh.connect = (async () => {
    const leg = await dialHost({
      ip: "127.0.0.1",
      port: sshPort,
      username: "x",
    });
    clients.push(leg.client);
    return leg;
  }) as typeof mock.ctx.ssh.connect;
  manager = createTunnelManager(mock.ctx);
  notify = vi.fn(async () => ({}));
  mock.ctx.notify.send = notify as unknown as typeof mock.ctx.notify.send;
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
    sourcePort: await freePort(),
    endpointPort: await listen(answeringServer()),
    maxRetries: 8,
    retryInterval: 100,
    autoStart: false,
  };
}

const state = () => manager!.statuses.get("t");
const waitFor = (status: string) =>
  vi.waitFor(() => expect(state()?.status).toBe(status), {
    timeout: 10_000,
    interval: 20,
  });

describe("a tunnel whose SSH server restarts", () => {
  it("says it is down, then comes back and carries data again", async () => {
    const config = await setup();
    await manager!.start(config);
    await waitFor("connected");
    expect(await exchange(config.sourcePort, "one")).toBe("got one");

    const port = ssh!.port;
    await ssh!.close();
    await waitFor("waiting");
    expect(state()?.connected).toBe(false);
    expect(manager!.runtimes.has("t")).toBe(false);
    await expect(exchange(config.sourcePort, "lost")).rejects.toThrow(
      "ECONNREFUSED",
    );

    ssh = await startLocalSshServer(os.tmpdir(), { port });
    await waitFor("connected");
    expect(await exchange(config.sourcePort, "two")).toBe("got two");
  });

  it("tells its owner by the tunnel's name, not its key", async () => {
    const config = await setup();
    await ssh!.close();
    for (const [displayName, title] of [
      ["Grafana", "Tunnel Grafana is down"],
      ["", `Tunnel on port ${config.sourcePort} is down`],
    ]) {
      const name = `7::0::web::${config.sourcePort}::${displayName}`;
      await manager!.start({ ...config, name, displayName, maxRetries: 1 });
      await vi.waitFor(
        () =>
          expect(notify).toHaveBeenCalledWith(
            expect.objectContaining({ title }),
          ),
        { timeout: 10_000 },
      );
    }
  });

  it("waits longer before each new try", () => {
    expect([1, 2, 3, 4, 5].map((n) => retryPause(5000, n))).toEqual([
      5000, 10_000, 20_000, 40_000, 60_000,
    ]);
    // A saved interval above the cap is kept.
    expect(retryPause(120_000, 3)).toBe(120_000);
    expect(retryPause(0, 1)).toBe(5000);
  });
});

describe("connections through a tunnel", () => {
  it("lets go of every channel after hundreds of short ones", async () => {
    const config = await setup();
    await manager!.start(config);
    await waitFor("connected");

    for (let batch = 0; batch < 6; batch++) {
      const replies = await Promise.all(
        Array.from({ length: 50 }, (_, i) =>
          exchange(config.sourcePort, `${batch}-${i}`),
        ),
      );
      expect(replies.at(-1)).toBe(`got ${batch}-49`);
    }
    const [client] = clients as Array<{ _chanMgr: { _count: number } }>;
    await vi.waitFor(() => expect(client._chanMgr._count).toBe(0));
  });

  it("closes the channel when a client is cut off", async () => {
    const config = await setup();
    await manager!.start(config);
    await waitFor("connected");

    const socket = net.connect(config.sourcePort, "127.0.0.1");
    socket.on("error", () => {});
    const [client] = clients as Array<{ _chanMgr: { _count: number } }>;
    await vi.waitFor(() => expect(client._chanMgr._count).toBe(1));
    socket.resetAndDestroy();
    await vi.waitFor(() => expect(client._chanMgr._count).toBe(0));
  });
});

describe("a port the server cannot listen on", () => {
  it("says it is in use and does not keep trying", async () => {
    const config = await setup();
    const taken = await listen(net.createServer());

    await expect(
      manager!.connect({ ...config, sourcePort: taken }, 0, {
        throwOnError: true,
      }),
    ).rejects.toThrow(`Port ${taken} is already in use on the Termix server`);
    expect(state()).toMatchObject({
      status: "failed",
      reason: `Port ${taken} is already in use on the Termix server`,
    });
  });
});
