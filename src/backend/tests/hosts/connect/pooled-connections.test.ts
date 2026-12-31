import os from "node:os";
import type { Client } from "ssh2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DisposableBag } from "../../../plugins/disposables.js";
import {
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import type { SshConnectHost } from "../../../hosts/connect/types.js";

const lost = vi.hoisted(() => ({
  hosts: new Set<number>(),
  databaseAway: false,
}));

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
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      hostsWithoutAccess: async (_userId: string, ids: number[]) => {
        if (lost.databaseAway) throw new Error("database is away");
        return ids.filter((id) => lost.hosts.has(id));
      },
    }),
  },
}));

const { createHostConnections, poolKeyFor } =
  await import("../../../hosts/connect/connections.js");
const { connectionPool } =
  await import("../../../hosts/ssh-connection-pool.js");
const { endLostAccess, startConnectionUpkeep } =
  await import("../../../hosts/connection-upkeep.js");
const { connectedHosts, endHostConnections } =
  await import("../../../hosts/open-connections.js");
const { sessionsEnded } = await import("../../../auth/session-ended.js");
const { pluginEvents, TOPICS } = await import("../../../plugins/events.js");
const { coreTimers } = await import("../../../schedule/timers.js");

let server: LocalSshServer;
let bag: DisposableBag;
let connections: ReturnType<typeof createHostConnections>;

function host(extra: Partial<SshConnectHost> = {}): SshConnectHost {
  return {
    id: 1,
    ip: "127.0.0.1",
    port: server.port,
    username: "web",
    userId: "owner",
    authType: "password",
    password: "secret",
    syncId: null,
    connectionOrigin: null,
    ...extra,
  } as SshConnectHost;
}

const use = (
  userId: string,
  on: SshConnectHost = host(),
  fn: (client: Client) => Promise<unknown> = async () => {},
): Promise<Client> =>
  connections.withConnection(
    { host: on, userId },
    { pool: "stats" },
    async (client) => {
      await fn(client);
      return client;
    },
  );

const openNow = (count: number) =>
  vi.waitFor(() => expect(server.connections()).toBe(count));

vi.spyOn(coreTimers, "every").mockReturnValue(undefined as never);
startConnectionUpkeep();

beforeEach(async () => {
  lost.hosts.clear();
  lost.databaseAway = false;
  server = await startLocalSshServer(os.tmpdir());
  bag = new DisposableBag("fixture");
  connections = createHostConnections({
    owner: "fixture",
    bag,
    audit: async () => {},
  });
});

afterEach(async () => {
  await bag.disposeAll();
  await server.close();
});

describe("a pooled connection", () => {
  it("is used again by the same person with the same login", async () => {
    expect(await use("anna")).toBe(await use("anna"));
    expect(server.connections()).toBe(1);
  });

  it("is never handed to another person", async () => {
    const anna = await use("anna");
    const ben = await use("ben");
    expect(ben).not.toBe(anna);
    expect(await use("anna")).toBe(anna);
    expect(await use("ben")).toBe(ben);
  });

  it.each([
    ["password", { password: "new" }],
    ["user name", { username: "root" }],
    ["sign in type", { authType: "none" }],
    ["jump hosts", { jumpHosts: [{ hostId: 5 }] }],
    ["proxy", { useSocks5: true, socks5Host: "proxy", socks5Port: 1080 }],
    ["proxy login", { socks5Password: "new" }],
    ["key", { key: Buffer.from("key") as never }],
    ["key passphrase", { keyPassword: "new" }],
    ["certificate", { certPublicKey: "cert" }],
  ])("is left behind when the %s changes", (_name, change) => {
    const key = (on: SshConnectHost) => poolKeyFor("f", "stats", on, "anna");
    expect(key(host())).toBe(key(host()));
    expect(key(host(change as Partial<SshConnectHost>))).not.toBe(key(host()));
  });

  it("does not show the login in its key", () => {
    const key = poolKeyFor("f", "stats", host({ password: "hunter2" }), "anna");
    expect(key).not.toContain("hunter2");
  });

  it("signs in again after a new password", async () => {
    const before = await use("anna");
    expect(await use("anna", host({ password: "new" }))).not.toBe(before);
  });

  it("is replaced when it dropped", async () => {
    const before = await use("anna");
    server.drop();
    await openNow(0);
    expect(await use("anna")).not.toBe(before);
  });
});

describe("closing what is no longer wanted", () => {
  it("closes a person's connections when they sign out", async () => {
    await use("anna");
    await use("ben");
    sessionsEnded({ userId: "anna" });
    await openNow(1);
    sessionsEnded({});
    await openNow(0);
  });

  it.each([
    ["edited", TOPICS.hostUpdated, 1],
    ["deleted", TOPICS.hostDeleted, 1],
  ])("closes them when the host is %s", async (_name, topic, hostId) => {
    await use("anna");
    await use("anna", host({ id: 2 }));
    pluginEvents.emit(topic, { hostId });
    await openNow(1);
  });

  it("ends open sessions when the host is deleted, not when it is edited", async () => {
    const { client } = await connections.connect({
      host: host(),
      userId: "anna",
    });
    let ended = false;
    client.once("close", () => (ended = true));
    pluginEvents.emit(TOPICS.hostUpdated, { hostId: 1 });
    await new Promise((done) => setTimeout(done, 30));
    expect(ended).toBe(false);
    pluginEvents.emit(TOPICS.hostDeleted, { hostId: 1 });
    await openNow(0);
  });

  it("lets a command finish before an edit closes its connection", async () => {
    let ended = false;
    await use("anna", host(), async (client) => {
      client.once("close", () => (ended = true));
      pluginEvents.emit(TOPICS.hostUpdated, { hostId: 1 });
      await new Promise((done) => setTimeout(done, 30));
      expect(ended).toBe(false);
    });
    await openNow(0);
  });

  it("ends the sessions of someone whose share is gone", async () => {
    const { client } = await connections.connect({
      host: host(),
      userId: "ben",
    });
    const closed = new Promise((done) => client.once("close", done));
    await use("anna", host({ id: 2 }));
    expect(connectedHosts()).toEqual(
      new Map([
        ["ben", new Set([1])],
        ["anna", new Set([2])],
      ]),
    );
    expect(await endLostAccess()).toBe(0);

    lost.hosts.add(1);
    lost.databaseAway = true;
    await expect(endLostAccess()).rejects.toThrow("database is away");
    expect(server.connections()).toBe(2);

    lost.databaseAway = false;
    expect(await endLostAccess()).toBe(1);
    await closed;
    await openNow(1);
    expect(connectedHosts().has("ben")).toBe(false);
  });

  it("ends every connection to a host when a connect rule says so", async () => {
    await use("anna");
    await connections.connect({ host: host(), userId: "ben" });
    expect(endHostConnections(1)).toBe(2);
    await openNow(0);
  });

  it("closes everything when its owner stops", async () => {
    await use("anna");
    await connections.connect({ host: host(), userId: "ben" });
    await bag.disposeAll();
    await openNow(0);
    expect(connectionPool.stats()).toEqual({
      keys: 0,
      connections: 0,
      waiting: 0,
    });
  });
});

describe("a host that allows few sessions", () => {
  const run = (client: Client, command: string) =>
    new Promise<string>((resolve, reject) => {
      client.exec(command, (error, stream) => {
        if (error) return reject(error);
        let out = "";
        stream.on("data", (chunk: Buffer) => (out += chunk));
        stream.on("close", () => resolve(out.trim()));
      });
    });

  it("runs the commands it refused once another is done", async () => {
    server.faults.maxSessions = 2;
    await use("anna", host(), async (client) => {
      const outputs = await Promise.all(
        [1, 2, 3, 4, 5, 6].map((n) => run(client, `sleep 0.02; echo ${n}`)),
      );
      expect(outputs).toEqual(["1", "2", "3", "4", "5", "6"]);
    });
    expect(server.connections()).toBe(1);
  });

  it("says so right away when none is allowed at all", async () => {
    server.faults.maxSessions = 0;
    await expect(
      use("anna", host(), (client) => run(client, "true")),
    ).rejects.toThrow(/Channel open failure/);
  });

  it("does not leave a waiting command behind when the host drops", async () => {
    server.faults.maxSessions = 1;
    await use("anna", host(), async (client) => {
      const running = run(client, "sleep 5");
      const waiting = run(client, "echo never");
      await vi.waitFor(() => expect(server.commands).toHaveLength(1));
      server.drop();
      await running;
      await expect(waiting).rejects.toThrow();
    });
  });
});
