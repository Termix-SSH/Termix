import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import type { FeatureContext } from "../../../features/types.js";
import {
  consoleCommand,
  kindAllowed,
  newTicket,
  openScreen,
  probeNode,
  registerConsole,
} from "../../../features/proxmox/console.js";
import { setRunningConsoleService } from "../../../features/remote-desktop/console-service.js";
import type { StreamDisplay } from "../../../features/remote-desktop/console-service.js";
import { FakeClient } from "../docker/fake-ssh.js";
import { setUp, USER } from "./support.js";
import { recording } from "../../fixtures/recording.js";

vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);

const vm = { type: "qemu" as const, vmid: 200, node: "pve1" };
const ct = { type: "lxc" as const, vmid: 101, node: "pve1" };
const size = { cols: 120, rows: 40 };

describe("console commands", () => {
  it("fits the console to the guest", () => {
    expect(kindAllowed(vm, "screen")).toBe(true);
    expect(kindAllowed(vm, "serial")).toBe(true);
    expect(kindAllowed(vm, "shell")).toBe(false);
    expect(kindAllowed(ct, "shell")).toBe(true);
    expect(kindAllowed(ct, "screen")).toBe(false);
    expect(consoleCommand(vm, "serial", "pve1", "root", size)).toEqual({
      command: "qm terminal 200",
      pty: true,
    });
  });

  it("reads the VNC ticket from stdin, never the command line", () => {
    const command = (privilege: "root" | "sudo" | "sudo-password") =>
      consoleCommand(vm, "screen", "pve1", privilege, size);
    expect(command("root")).toEqual({
      command: `bash -c 'read -r t; export LC_PVE_TICKET="$t"; exec qm vncproxy 200'`,
      pty: false,
    });
    expect(command("sudo").command).toMatch(/^sudo -n bash -c /);
    expect(command("sudo-password").command).toMatch(/^sudo -S -p '' bash -c /);
  });

  it("hops to the guest's node with the ticket as an env var", () => {
    expect(
      consoleCommand(vm, "screen", "pve2", "root", size).command,
    ).toContain(
      "ssh -e none -T -o BatchMode=yes -o SendEnv=LC_PVE_TICKET root@pve1 qm vncproxy 200",
    );
    expect(consoleCommand(ct, "shell", "pve2", "sudo", size)).toEqual({
      command:
        "sudo -n ssh -e none -tt -o BatchMode=yes root@pve1 pct enter 101",
      pty: true,
    });
  });

  it("gives a login with a sudo password a pty through script", () => {
    expect(consoleCommand(ct, "shell", "pve1", "sudo-password", size)).toEqual({
      command:
        "sudo -S -p '' script -qfec 'stty rows 40 cols 120; exec pct enter 101' /dev/null",
      pty: false,
    });
  });

  it("refuses a node or id that could break the command", () => {
    for (const bad of [{ node: "a;b" }, { vmid: 1.5 }, { vmid: -1 }]) {
      expect(() =>
        consoleCommand({ ...vm, ...bad }, "screen", "pve1", "root", size),
      ).toThrow();
    }
  });

  it("makes 8 character tickets", () => {
    expect(newTicket()).toMatch(/^[A-Za-z0-9]{8}$/);
    expect(newTicket()).not.toBe(newTicket());
  });
});

it("finds root, sudo and the node name", async () => {
  const probe = (stdout: string, password?: string) =>
    probeNode(new FakeClient([[/./, { stdout }]]) as never, password);
  expect(await probe("0 pve1 no")).toEqual({ privilege: "root", node: "pve1" });
  expect(await probe("1000 pve2 yes")).toEqual({
    privilege: "sudo",
    node: "pve2",
  });
  expect(await probe("1000 pve2 no", "pw")).toMatchObject({
    privilege: "sudo-password",
  });
  await expect(probe("1000 pve2 no")).rejects.toMatchObject({
    key: "features.proxmox.errors.needsRoot",
  });
});

let t: Awaited<ReturnType<typeof setUp>>;
beforeEach(async () => {
  t = await setUp();
  t.cluster.guests = [
    { vmid: 200, type: "qemu", name: "web", node: "pve1", status: "running" },
    { vmid: 101, type: "lxc", name: "db", node: "pve1", status: "running" },
    { vmid: 102, type: "lxc", name: "off", node: "pve1", status: "stopped" },
  ];
});
afterEach(async () => {
  setRunningConsoleService(null);
  await t.adapter.close();
});

describe("a VM's screen", () => {
  it("hands remote desktop a stream that got the ticket first", async () => {
    let display!: StreamDisplay;
    setRunningConsoleService({
      openStream: async (given) => {
        display = given;
        return { token: "tok", sessionId: "s" };
      },
    });
    expect(await openScreen(t.ctx, t.node.id, 200)).toEqual({
      token: "tok",
      sessionId: "s",
    });
    expect(display).toMatchObject({ hostId: t.node.id, name: "web" });
    expect(t.cluster.client.commands.at(-1)).not.toContain("vncproxy");
    const opened = display.dial();
    await vi.waitFor(() =>
      expect(t.cluster.client.commands.at(-1)).toContain("qm vncproxy 200"),
    );
    await opened;
    expect(t.cluster.client.streams.at(-1)!.written).toEqual([
      `${display.password}\n`,
    ]);
    expect(t.cluster.client.commands.join()).not.toContain(display.password);
    expect(t.dispose).not.toHaveBeenCalled();
    display.dispose();
    display.dispose();
    expect(t.dispose).toHaveBeenCalledTimes(1);
  });

  it("logs why the node could not give the screen", async () => {
    let display!: StreamDisplay;
    setRunningConsoleService({
      openStream: async (given) => {
        display = given;
        return { token: "tok" };
      },
    });
    t.cluster.broken.set("qm vncproxy", {
      stderr: "Permission denied (publickey).\n",
      code: 255,
    });
    await openScreen(t.ctx, t.node.id, 200);
    await display.dial();
    await vi.waitFor(() =>
      expect(t.ctx.log.warn).toHaveBeenCalledWith(
        "Screen of guest 200: Permission denied (publickey).",
      ),
    );
  });

  it("closes its login when the display could not start", async () => {
    setRunningConsoleService({
      openStream: async () => {
        throw new Error("no port");
      },
    });
    await expect(openScreen(t.ctx, t.node.id, 200)).rejects.toThrow("no port");
    expect(t.dispose).toHaveBeenCalledTimes(1);
  });

  it.each([
    [101, "noGuest"],
    [999, "noGuest"],
    [103, "notRunning"],
  ])("refuses guest %i", async (vmid, key) => {
    t.cluster.guests.push({
      vmid: 103,
      type: "qemu",
      node: "pve1",
      status: "stopped",
    });
    setRunningConsoleService({ openStream: vi.fn() });
    await expect(openScreen(t.ctx, t.node.id, vmid)).rejects.toMatchObject({
      key: `features.proxmox.errors.${key}`,
    });
    expect(t.dispose).toHaveBeenCalledTimes(1);
  });

  it("needs edit access and remote desktop", async () => {
    await expect(openScreen(t.ctx, t.node.id, 200)).rejects.toMatchObject({
      key: "features.proxmox.errors.noScreen",
    });
    setRunningConsoleService({ openStream: vi.fn() });
    t.access.set(t.node.id, "connect");
    await expect(openScreen(t.ctx, t.node.id, 200)).rejects.toMatchObject({
      key: "features.proxmox.errors.noAccess",
    });
    expect(t.cluster.client.commands).toEqual([]);
  });
});

describe("a text console", () => {
  let server: http.Server;
  let url: string;
  let allowed: boolean;
  let permission: Promise<boolean> | null;
  let stop: () => void;

  beforeEach(async () => {
    allowed = true;
    permission = null;
    const ctx = {
      ...t.ctx,
      rbac: { hasFor: () => permission ?? Promise.resolve(allowed) },
      disposables: { add: (fn: () => void) => (stop = fn) },
      ws: {
        route: (_path: string, handler: (connection: object) => unknown) => {
          server = http.createServer();
          new WebSocketServer({ server }).on("connection", (socket, req) =>
            handler({
              socket,
              userId: req.url === "/anon" ? undefined : USER,
            }),
          );
        },
      },
    } as unknown as FeatureContext;
    registerConsole(ctx);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    recording.reset();
    stop();
    server.closeAllConnections();
    server.close();
  });

  function open(path = "/") {
    const ws = new WebSocket(url + path);
    const messages: Array<Record<string, unknown>> = [];
    let closed = 0;
    ws.on("message", (raw) => messages.push(JSON.parse(String(raw))));
    ws.on("close", (code) => (closed = code));
    return {
      ws,
      messages,
      closed: () => vi.waitFor(() => expect(closed).toBeGreaterThan(0)),
      code: () => closed,
      connect: async (data: object) => {
        await new Promise((resolve) => ws.once("open", resolve));
        ws.send(
          JSON.stringify({
            type: "connect",
            data: { hostId: t.node.id, ...data },
          }),
        );
      },
      send: (message: object) => ws.send(JSON.stringify(message)),
    };
  }

  it("carries a container's shell both ways", async () => {
    const c = open();
    await c.connect({ vmid: 101, kind: "shell", cols: 100, rows: 30 });
    await vi.waitFor(() =>
      expect(c.messages).toContainEqual({ type: "connected" }),
    );
    const { client } = t.cluster;
    expect(client.commands.at(-1)).toBe("pct enter 101");
    expect(client.options.at(-1)).toEqual({
      pty: { term: "xterm-256color", cols: 100, rows: 30 },
    });
    const stream = client.streams.at(-1)!;
    const euro = Buffer.from("€");
    stream.emit("data", euro.subarray(0, 1));
    stream.emit("data", euro.subarray(1));
    await vi.waitFor(() =>
      expect(c.messages.map((m) => m.data ?? "").join("")).toBe("€"),
    );
    c.send({ type: "input", data: "ls\r" });
    c.send({ type: "resize", data: { cols: 90, rows: 20 } });
    await vi.waitFor(() => expect(stream.window).toEqual([20, 90]));
    expect(stream.written).toEqual(["ls\r"]);
    expect(t.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "proxmox_console_connect" }),
    );
    stream.emit("close");
    await c.closed();
    expect(c.messages.at(-1)).toEqual({ type: "disconnected" });
    expect(t.dispose).toHaveBeenCalled();
  });

  it("records the console", async () => {
    recording.policy = { on: true, required: false, typedKeys: false };
    const c = open();
    await c.connect({ vmid: 101, kind: "shell", cols: 100, rows: 30 });
    await vi.waitFor(() =>
      expect(c.messages).toContainEqual({ type: "connected" }),
    );
    expect(c.messages).toContainEqual({
      type: "recording",
      active: true,
      required: false,
    });
    const [made] = recording.made;
    expect(made.subject).toMatchObject({
      hostId: t.node.id,
      userId: USER,
      protocol: "proxmox",
    });
    t.cluster.client.streams.at(-1)!.emit("data", Buffer.from("hello"));
    c.send({ type: "input", data: "secret\r" });
    c.send({ type: "resize", data: { cols: 90, rows: 20 } });
    await vi.waitFor(() => expect(made.data).toContain('"r","90x20"'));
    expect(made.data).toContain('"o","hello"');
    expect(made.data).not.toContain("secret");
    c.ws.close();
    await vi.waitFor(() => expect(made.end).not.toBeNull());
  });

  it("stops the recording by hand", async () => {
    recording.policy.on = true;
    const c = open();
    await c.connect({ vmid: 101, kind: "shell" });
    await vi.waitFor(() =>
      expect(c.messages).toContainEqual({ type: "connected" }),
    );
    c.send({ type: "set_recording", data: { on: false } });
    await vi.waitFor(() =>
      expect(c.messages.at(-1)).toMatchObject({ active: false }),
    );
  });

  it("opens no console that can't be recorded and has to be", async () => {
    recording.require();
    recording.startFails = "diskFull";
    const c = open();
    await c.connect({ vmid: 101, kind: "shell" });
    await c.closed();
    expect(c.messages).toContainEqual({
      type: "error",
      code: "RECORDING_REQUIRED",
      message: expect.any(String),
    });
    expect(t.cluster.client.commands).not.toContain("pct enter 101");
  });

  it("ends the login when the browser leaves", async () => {
    const c = open();
    await c.connect({ vmid: 200, kind: "serial" });
    await vi.waitFor(() =>
      expect(c.messages).toContainEqual({ type: "connected" }),
    );
    c.ws.close();
    await vi.waitFor(() => expect(t.dispose).toHaveBeenCalledTimes(1));
    expect(t.cluster.client.streams.at(-1)!.ended).toBe(true);
  });

  it.each([
    [{ vmid: 101, kind: "serial" }, "noGuest"],
    [{ vmid: 101, kind: "screen" }, "noGuest"],
    [{ vmid: "101", kind: "shell" }, "noGuest"],
    [{ vmid: 102, kind: "shell" }, "notRunning"],
  ])("refuses %o", async (data, key) => {
    const c = open();
    await c.connect(data);
    await c.closed();
    expect(c.messages).toEqual([
      { type: "error", key: `features.proxmox.errors.${key}` },
    ]);
  });

  it("needs edit access to the node", async () => {
    t.access.set(t.node.id, "connect");
    const c = open();
    await c.connect({ vmid: 101, kind: "shell" });
    await c.closed();
    expect(c.messages).toEqual([
      { type: "error", key: "features.proxmox.errors.noAccess" },
    ]);
  });

  it("keeps a connect sent while the permission is still being read", async () => {
    let answer!: (ok: boolean) => void;
    permission = new Promise<boolean>((resolve) => (answer = resolve));
    const c = open();
    await c.connect({ vmid: 101, kind: "shell" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    answer(true);
    await vi.waitFor(() =>
      expect(c.messages).toContainEqual({ type: "connected" }),
    );
  });

  it("closes on someone signed out or without the permission", async () => {
    const anon = open("/anon");
    await anon.closed();
    expect(anon.code()).toBe(1008);
    allowed = false;
    const c = open();
    await c.closed();
    expect(c.code()).toBe(1008);
  });
});
