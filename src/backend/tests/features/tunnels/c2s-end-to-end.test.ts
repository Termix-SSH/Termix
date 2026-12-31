import os from "node:os";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createC2SRelay } from "../../../features/tunnels/c2s-relay.js";
import { createC2SRuntime } from "../../../features/tunnels/c2s-local/runtime.js";
import {
  dialHost,
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import { host, manifest } from "./helpers";

/**
 * The desktop's runtime, the server's relay and a real SSH server, joined the
 * way they are in use.
 */

const cleanups: Array<() => unknown> = [];
let ssh: LocalSshServer;

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: net.Server | http.Server): Promise<number> {
  cleanups.push(() => server.close());
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return (server.address() as AddressInfo).port;
}

async function freePort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((done) => probe.close(() => done()));
  return port;
}

async function setup() {
  ssh = await startLocalSshServer(os.tmpdir());
  cleanups.push(() => ssh.close());
  const sshPort = ssh.port;

  const mock = createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    permissions: ["tunnels.use"],
    hosts: [host()],
  });
  mock.ctx.ssh.connect = (async () =>
    dialHost({
      ip: "127.0.0.1",
      port: sshPort,
      username: "x",
    })) as typeof mock.ctx.ssh.connect;
  const relay = createC2SRelay(mock.ctx);

  const web = http.createServer();
  const sockets = new WebSocketServer({ server: web });
  sockets.on("connection", (ws) => relay(ws, "user-1"));
  cleanups.push(() => {
    for (const client of sockets.clients) client.terminate();
    sockets.close();
  });
  const serverPort = await listen(web);

  const runtime = createC2SRuntime({
    getLink: async () => ({
      serverUrl: `http://127.0.0.1:${serverPort}`,
      token: "token",
      headers: {},
      allowInvalidCertificate: false,
    }),
    linkJson: async () => null,
    relayPath: "/relay",
    attachAuth: () => {},
    onStatuses: () => {},
    log: () => {},
  });
  cleanups.push(() => runtime.stopAll());
  return runtime;
}

type Runtime = Awaited<ReturnType<typeof setup>>;

const waitFor = (runtime: Runtime, status: string) =>
  vi.waitFor(() => expect(runtime.statuses().t?.status).toBe(status), {
    timeout: 10_000,
    interval: 20,
  });

async function local(runtime: Runtime, targetPort: number, more = {}) {
  const tunnel = {
    name: "t",
    mode: "local" as const,
    sourceHostId: 7,
    sourcePort: await freePort(),
    endpointPort: targetPort,
    maxRetries: 8,
    retryInterval: 0.1,
    ...more,
  };
  expect(await runtime.start(tunnel)).toMatchObject({ success: true });
  await waitFor(runtime, "CONNECTED");
  return tunnel.sourcePort;
}

/** Sends, says it is done, and reads what comes back. */
function exchange(port: number, text: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    const got: Buffer[] = [];
    socket.on("data", (chunk) => got.push(chunk));
    socket.on("end", () => resolve(Buffer.concat(got)));
    socket.on("error", reject);
    socket.end(text);
  });
}

/** Answers once the client is done sending, then closes. */
function answering(reply: (got: string) => string | Buffer): net.Server {
  return net.createServer({ allowHalfOpen: true }, (socket) => {
    let got = "";
    socket.on("error", () => {});
    socket.on("data", (chunk) => (got += chunk));
    socket.on("end", () => socket.end(reply(got)));
  });
}

describe("a client tunnel from this computer", () => {
  it("carries the answer to a program that is done sending", async () => {
    const runtime = await setup();
    const port = await local(
      runtime,
      await listen(answering((got) => `got ${got}`)),
    );

    expect(String(await exchange(port, "one"))).toBe("got one");
  });

  it("hands over all of a large download before closing", async () => {
    const runtime = await setup();
    const file = randomBytes(16 * 1024 * 1024);
    const port = await local(runtime, await listen(answering(() => file)));

    const got = await exchange(port, "get");
    const digest = (data: Buffer) =>
      createHash("sha256").update(data).digest("hex");
    expect(got.length).toBe(file.length);
    expect(digest(got)).toBe(digest(file));
  });

  it("comes back after the SSH server restarts", async () => {
    const runtime = await setup();
    const port = await local(
      runtime,
      await listen(answering((got) => `got ${got}`)),
    );
    const sshPort = ssh.port;

    await ssh.close();
    await waitFor(runtime, "WAITING");
    expect(runtime.statuses().t.connected).toBe(false);

    ssh = await startLocalSshServer(os.tmpdir(), { port: sshPort });
    cleanups.push(() => ssh.close());
    await waitFor(runtime, "CONNECTED");
    expect(String(await exchange(port, "two"))).toBe("got two");
  });

  it("says why it stopped trying", async () => {
    const runtime = await setup();
    await local(runtime, await listen(answering(String)), {
      maxRetries: 2,
      retryInterval: 0.01,
    });

    await ssh.close();
    await waitFor(runtime, "ERROR");
    expect(runtime.statuses().t.reason).toContain("ECONNREFUSED");
  });

  it("tries again when start is pressed on one that gave up", async () => {
    const runtime = await setup();
    const target = await listen(answering((got) => `got ${got}`));
    const port = await local(runtime, target, {
      maxRetries: 1,
      retryInterval: 0.01,
    });
    const sshPort = ssh.port;
    await ssh.close();
    await waitFor(runtime, "ERROR");

    ssh = await startLocalSshServer(os.tmpdir(), { port: sshPort });
    cleanups.push(() => ssh.close());
    await runtime.start({
      name: "t",
      mode: "local",
      sourceHostId: 7,
      sourcePort: port,
      endpointPort: target,
    });
    await waitFor(runtime, "CONNECTED");
    expect(String(await exchange(port, "back"))).toBe("got back");
  });

  it("stays stopped when stopped while waiting", async () => {
    const runtime = await setup();
    const port = await local(runtime, await listen(answering(String)), {
      retryInterval: 0.3,
    });

    await ssh.close();
    await waitFor(runtime, "WAITING");
    await runtime.stop("t");
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(runtime.statuses()).toEqual({});
    await expect(exchange(port, "x")).rejects.toThrow("ECONNREFUSED");
  });

  it("opens one tunnel when start is pressed twice", async () => {
    const runtime = await setup();
    const tunnel = {
      name: "t",
      mode: "local" as const,
      sourceHostId: 7,
      sourcePort: await freePort(),
      endpointPort: await listen(answering(String)),
    };

    const results = await Promise.all([
      runtime.start(tunnel),
      runtime.start(tunnel),
    ]);

    expect(results).toEqual([
      { success: true, tunnelName: "t" },
      { success: true, tunnelName: "t" },
    ]);
    await waitFor(runtime, "CONNECTED");
  });
});

describe("a client tunnel back to this computer", () => {
  async function remote(runtime: Runtime, targetPort: number) {
    const tunnel = {
      name: "t",
      mode: "remote" as const,
      sourceHostId: 7,
      sourcePort: await freePort(),
      endpointPort: targetPort,
      maxRetries: 8,
      retryInterval: 0.1,
    };
    expect(await runtime.start(tunnel)).toMatchObject({ success: true });
    await waitFor(runtime, "CONNECTED");
    return tunnel.sourcePort;
  }

  it("carries the answer to a program that is done sending", async () => {
    const runtime = await setup();
    const port = await remote(
      runtime,
      await listen(answering((got) => `got ${got}`)),
    );

    expect(String(await exchange(port, "one"))).toBe("got one");
  });

  it("keeps its row and comes back after the SSH server restarts", async () => {
    const runtime = await setup();
    const port = await remote(
      runtime,
      await listen(answering((got) => `got ${got}`)),
    );
    const sshPort = ssh.port;

    await ssh.close();
    await waitFor(runtime, "WAITING");

    ssh = await startLocalSshServer(os.tmpdir(), { port: sshPort });
    cleanups.push(() => ssh.close());
    await waitFor(runtime, "CONNECTED");
    expect(String(await exchange(port, "two"))).toBe("got two");
  });

  it("is gone when stopped while waiting", async () => {
    const runtime = await setup();
    await remote(runtime, await listen(answering(String)));

    await ssh.close();
    await waitFor(runtime, "WAITING");
    await runtime.stop("t");
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(runtime.statuses()).toEqual({});
  });
});
