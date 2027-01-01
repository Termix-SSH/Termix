// The server inside the desktop app, linked to the server under test.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import {
  Client,
  anonymous,
  base,
  signIn,
  unique,
  userInfo,
} from "./helpers/client.ts";
import { target } from "./helpers/env.ts";
import { startOwn } from "./helpers/global.ts";
import { sshHost } from "./helpers/hosts.ts";
import { leavesNothingOpen } from "./helpers/server.ts";
import { closeHost, greeting, onHost } from "./helpers/ssh.ts";
import { Socket } from "./helpers/socket.ts";

const TUNNELS = "/plugin-api/tunnels/c2s-local";
const FILES = "/plugin-api/file-manager";

let app: Awaited<ReturnType<typeof startOwn>>;
let me: Client;
let hostId = 0;
const userData = fs.mkdtempSync("/tmp/termix-e2e-user-");

beforeAll(async () => {
  await sshHost();
  app = await startOwn({
    ELECTRON_EMBEDDED: "true",
    ELECTRON_USER_DATA: userData,
  });
  const page = new Client(null, { "x-electron-app": "true" }, app.url);
  const { token } = await page.post("/users/internal/auto-session");
  me = new Client(token, { "x-electron-app": "true" }, app.url);
});

afterAll(async () => {
  await me?.post("/plugin-api/sync/link/unlink", { keepData: false });
  await app?.stop();
  fs.rmSync(userData, { recursive: true, force: true });
  await closeHost();
});

const open = (route: string) =>
  Socket.open(`/plugin-ws${route}`, me.token, { at: app.url });

it("links to the server and gets its hosts", async () => {
  await anonymous().want(403, "POST", "/users/internal/auto-session");
  expect(
    await me.post("/plugin-api/sync/link/probe", { serverUrl: base() }),
  ).toMatchObject({ ok: true, version: expect.any(String) });
  const login = await signIn(userInfo().username, userInfo().password);
  await me.post("/plugin-api/sync/link/complete", {
    serverUrl: base(),
    token: login.token,
    mode: "merge",
    deviceName: "E2E embedded",
  });
  await expect
    .poll(
      async () => {
        const host = (await me.get("/host/db/host")).find(
          (entry) => entry.name === "E2E shared host",
        );
        hostId = host?.id ?? 0;
        return hostId;
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);
  expect(await me.get("/plugin-api/sync/link/status")).toMatchObject({
    linked: true,
  });
});

it("runs a client tunnel through the server", async () => {
  await leavesNothingOpen(async () => {
    const events = await open("/tunnels/c2s-local/events");
    await events.next("statuses");
    const host = await me.get(`/host/db/host/${hostId}`);
    const sourcePort = await new Promise<number>((resolve) => {
      const server = net.createServer().listen(0, "127.0.0.1", () => {
        const { port } = server.address() as net.AddressInfo;
        server.close(() => resolve(port));
      });
    });
    const tunnel = {
      name: unique("client"),
      scope: "c2s",
      mode: "local",
      sourceHostId: hostId,
      sourceHostSyncId: host.syncId,
      sourcePort,
      endpointPort: target.port,
      bindHost: "127.0.0.1",
      targetHost: "127.0.0.1",
    };
    expect(await me.post(`${TUNNELS}/start`, { tunnel, index: 0 })).toEqual(
      expect.objectContaining({ success: true }),
    );
    const status = await events.until("the tunnel's result", () =>
      events.messages
        .map((m) => m.statuses?.[tunnel.name])
        .find((s) => s?.connected || s?.status === "ERROR"),
    );
    expect(status).toMatchObject({ connected: true });
    expect(await greeting(sourcePort)).toMatch(/^SSH-2\.0/);
    await me.post(`${TUNNELS}/stop`, { tunnelName: tunnel.name });
    await expect(greeting(sourcePort)).rejects.toThrow("ECONNREFUSED");
    await events.close();
  });
});

it("copies a file to a host and tells the page how far it is", async () => {
  const events = await open("/file-manager/local-events");
  const file = path.join(app.workDir, "local.txt");
  fs.writeFileSync(file, "from this computer");
  const sessionId = unique("fm");
  const folder = `/tmp/${unique("up")}`;
  await onHost(`mkdir ${folder}`);
  const connected = await me.post(`${FILES}/connect`, {
    sessionId,
    hostId,
    ip: target.host,
    port: target.port,
    username: target.user,
  });
  expect(connected).toMatchObject({ status: "success" });
  const transferId = unique("transfer");
  expect(
    await me.post(`${FILES}/local/upload`, {
      transferId,
      localPath: file,
      origin: "local",
      fields: { sessionId, path: folder, hostId },
    }),
  ).toEqual({ success: true, bytes: 18 });
  await events.until("the end of the copy", () =>
    events.messages.some(
      (m) =>
        m.type === "progress" &&
        m.transferId === transferId &&
        m.transferred === m.total,
    ),
  );
  expect(await onHost(`cat ${folder}/local.txt`)).toBe("from this computer");
  await onHost(`rm -r ${folder}`);
  await me.post(`${FILES}/disconnect`, { sessionId });
  await events.close();
});

it("opens a shell on this computer", async () => {
  const shell = await open("/ssh-terminal/local-terminal?cols=80&rows=24");
  const { shells } = await shell.next("shells");
  expect(shells).toContainEqual({
    id: expect.any(String),
    name: expect.any(String),
    custom: expect.any(Boolean),
  });
  await shell.next("started");
  shell.send({ type: "ready" });
  shell.send({ type: "resize", cols: 100, rows: 30 });
  shell.send({ type: "input", data: "echo $((40+2)) $(tput cols)\r" });
  const output = () =>
    shell.messages
      .filter((m) => m.type === "data")
      .map((m) => m.data)
      .join("");
  await shell.until("the answer", () => output().includes("42 100"));
  shell.send({ type: "input", data: "exit\r" });
  expect(await shell.next("exit")).toMatchObject({ exitCode: 0 });
  await shell.close();
});

it("lists the serial ports, and opens only those", async () => {
  const serial = await open("/serial/console");
  serial.send({ type: "list" });
  expect((await serial.next("ports")).data).toEqual(expect.any(Array));
  serial.send({
    type: "connect",
    data: {
      path: "/etc/hostname",
      baudRate: 9600,
      dataBits: 8,
      stopBits: 1,
      parity: "none",
      flowControl: "none",
    },
  });
  expect((await serial.next("error")).code).toBe("notFound");
  await serial.close();
});
