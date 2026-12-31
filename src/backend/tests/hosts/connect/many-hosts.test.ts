import os from "node:os";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import type { Client } from "ssh2";
import { expect, it, vi } from "vitest";
import { DisposableBag } from "../../../plugins/disposables.js";
import { startLocalSshServer } from "../../fixtures/local-ssh-server.js";
import type { SshConnectHost } from "../../../hosts/connect/types.js";

vi.mock("../../../hosts/host-key-verifier.js", () => ({
  SSHHostKeyVerifier: {
    preloadHostData: async () => null,
    createHostVerifier:
      async () => (_key: Buffer, verify: (ok: boolean) => void) =>
        verify(true),
  },
}));
vi.mock("../../../sync/withheld-login.js", () => ({
  sharedLoginWithheld: async () => false,
  WITHHELD_LOGIN_MESSAGE: "",
}));

const { createHostConnections } =
  await import("../../../hosts/connect/connections.js");
const { runExec } = await import("../../../hosts/connect/run-exec.js");
const { connectionPool } =
  await import("../../../hosts/ssh-connection-pool.js");
const { connectedHosts } = await import("../../../hosts/open-connections.js");
const { listConnectionDetails } =
  await import("../../../hosts/connect/connection-details.js");

const HOSTS = 500;
const AT_ONCE = 40;

setFlagsFromString("--expose_gc");
const collect = runInNewContext("gc") as () => void;

/** Everything that keeps the process awake, counted by kind. */
function resources(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const kind of process.getActiveResourcesInfo()) {
    if (/TCP|Timeout|Process|Pipe/.test(kind)) {
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
  }
  return counts;
}

async function heapMb(): Promise<number> {
  await new Promise((done) => setTimeout(done, 50));
  collect();
  return process.memoryUsage().heapUsed / 1024 / 1024;
}

it("leaves nothing open after 500 hosts whose connections die at random", async () => {
  const server = await startLocalSshServer(os.tmpdir());
  server.stub.set(/^uptime$/, { stdout: "up" });
  const bag = new DisposableBag("load");
  const connections = createHostConnections({
    owner: "load",
    bag,
    audit: async () => {},
  });
  // The same order of accidents on every run.
  let seed = 27;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  const visit = async (id: number): Promise<"ok" | "failed"> => {
    const host = {
      id,
      ip: "127.0.0.1",
      port: server.port,
      username: "web",
      userId: "owner",
      authType: "password",
      password: "secret",
      syncId: null,
      connectionOrigin: null,
    } as unknown as SshConnectHost;
    const fate = chance();
    const work = async (client: Client) => {
      const socket = (client as unknown as { _sock: { destroy(): void } })
        ._sock;
      if (fate < 0.15) setTimeout(() => socket.destroy(), chance() * 5);
      const run = () => runExec(client as never, "uptime", { timeoutMs: 5000 });
      const results = await Promise.all([run(), run(), run()]);
      expect(results[0].stdout).toBe("up");
      if (fate > 0.9) socket.destroy();
    };
    const target = { host, userId: `user-${id % 7}` };
    try {
      if (id % 5 === 0) {
        const connection = await connections.connect(target);
        await work(connection.client).finally(connection.dispose);
      } else {
        await connections.withConnection(target, { pool: "load" }, work);
      }
      return "ok";
    } catch {
      return "failed";
    }
  };

  const round = async () => {
    const results: Array<"ok" | "failed"> = [];
    let next = 1;
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        while (next <= HOSTS) results.push(await visit(next++));
      }),
    );
    return results;
  };

  const first = await round();
  expect(first.filter((result) => result === "failed").length).toBeGreaterThan(
    10,
  );
  expect(first.filter((result) => result === "ok").length).toBeGreaterThan(350);
  expect(connectionPool.stats().connections).toBeLessThanOrEqual(256);
  const settled = await heapMb();
  await round();
  await round();
  expect((await heapMb()) - settled).toBeLessThan(15);

  await bag.disposeAll();
  expect(connectionPool.stats()).toEqual({
    keys: 0,
    connections: 0,
    waiting: 0,
  });
  await vi.waitFor(() => expect(server.connections()).toBe(0));
  await server.close();
  // Not waitFor: its own timers would count too.
  await new Promise((done) => setTimeout(done, 200));
  expect(resources()).toEqual({});
  expect(connectedHosts().size).toBe(0);
  expect(listConnectionDetails("user-1")).toEqual([]);
}, 60_000);
