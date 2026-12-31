import { EventEmitter } from "node:events";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMockCtx,
  type MockPluginContext,
} from "../../../plugins/sdk/testing.js";
import type { PluginWebSocketConnection } from "../../../plugins/sdk/backend.js";
import { activate } from "../../../features/docker/activate.js";
import { manifest, sshHost } from "./server.js";
import { FakeClient, FakeStream } from "./fake-ssh.js";
import { recording } from "../../fixtures/recording.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);

/** A ws WebSocket as far as the console uses one. */
class FakeSocket extends EventEmitter {
  readyState = 1;
  sent: Array<Record<string, unknown>> = [];
  closedWith: [number, string] | null = null;

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  ping() {}

  close(code: number, reason: string) {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.closedWith = [code, reason];
    this.emit("close");
  }

  message(payload: unknown) {
    this.emit("message", Buffer.from(JSON.stringify(payload)));
  }
}

function consoleClient() {
  const shells: FakeStream[] = [];
  const client = new FakeClient([
    [/test -x \/bin\/bash/, { stdout: "yes\n" }],
    [/exec -it abc123 \/bin\/bash/, (stream) => shells.push(stream)],
  ]);
  return { client, shells };
}

async function activated(client: FakeClient): Promise<MockPluginContext> {
  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest,
    sandbox: true,
    capabilities: manifest.capabilities,
    router: () => express.Router(),
    permissions: ["docker.use"],
    sshHosts: [sshHost(7)],
    sshClient: client,
  });
  await mock.ctx.settings.setHost(7, "enableDocker", true);
  // Like the runtime, disposing a connection ends its client.
  const connect = mock.ctx.ssh.connect;
  mock.ctx.ssh.connect = (async (...args: Parameters<typeof connect>) => ({
    ...(await connect(...args)),
    dispose: () => client.end(),
  })) as typeof connect;
  await activate(await featureContextOf(mock));
  return mock;
}

async function openConsole(mock: MockPluginContext, userId = "user-1") {
  const route = mock.wsRoutes.find((r) => r.path === "/console");
  expect(route?.options).toEqual({ public: true, optionalAuth: true });
  const socket = new FakeSocket();
  mock.setActor(userId || undefined);
  await route!.handler!({
    userId,
    request: {},
    socket,
    clientIp: "127.0.0.1",
    requestOrigin: "http://localhost",
    isDataUnlocked: () => true,
  } as PluginWebSocketConnection);
  return socket;
}

async function until(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  expect(check()).toBe(true);
}

let disposals: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  recording.reset();
  for (const dispose of disposals.reverse()) await dispose();
  disposals = [];
});

describe("docker console", () => {
  it("refuses a socket without a user", async () => {
    const mock = await activated(consoleClient().client);
    disposals.push(...mock.disposals);
    const socket = await openConsole(mock, "");
    expect(socket.closedWith?.[0]).toBe(1008);
  });

  it("closes an open console on disable, and the next enable works", async () => {
    const first = consoleClient();
    const mock = await activated(first.client);

    const socket = await openConsole(mock);
    socket.message({
      type: "connect",
      data: {
        hostConfig: { id: 7, ip: "10.0.0.7" },
        containerId: "abc123",
        shell: "bash",
        cols: 100,
        rows: 30,
      },
    });
    await until(() => socket.sent.some((m) => m.type === "connected"));
    socket.message({ type: "input", data: "ls\n" });
    await until(() => first.shells[0]?.written.includes("ls\n") ?? false);

    // Disable: the runtime empties the disposable bag.
    for (const dispose of [...mock.disposals].reverse()) await dispose();
    expect(first.shells[0].ended).toBe(true);
    expect(first.client.ended).toBe(true);
    expect(socket.closedWith?.[0]).toBe(1001);

    // Enable again: a fresh activate on the same module serves a new console.
    const second = consoleClient();
    const again = await activated(second.client);
    disposals.push(...again.disposals);
    const next = await openConsole(again);
    next.message({
      type: "connect",
      data: { hostConfig: { id: 7, ip: "10.0.0.7" }, containerId: "abc123" },
    });
    await until(() => next.sent.some((m) => m.type === "connected"));
    second.shells[0].emit("data", Buffer.from("hello"));
    await until(() =>
      next.sent.some((m) => m.type === "output" && m.data === "hello"),
    );
  });

  it("holds a size that comes before the shell is up until docker listens", async () => {
    const { client, shells } = consoleClient();
    const mock = await activated(client);
    disposals.push(...mock.disposals);
    const socket = await openConsole(mock);
    socket.message({
      type: "connect",
      data: { hostConfig: { id: 7, ip: "10.0.0.7" }, containerId: "abc123" },
    });
    await until(() => socket.sent.some((m) => m.type === "connected"));
    const setWindow = vi.fn();
    Object.assign(shells[0], { setWindow });

    socket.message({ type: "resize", data: { cols: 90, rows: 20 } });
    socket.message({ type: "resize", data: { cols: 101, rows: 33 } });
    expect(setWindow).not.toHaveBeenCalled();
    shells[0].emit("data", Buffer.from("$ "));
    socket.message({ type: "resize", data: { cols: 102, rows: 34 } });
    shells[0].emit("data", Buffer.from("ls"));
    expect(setWindow).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(setWindow).toHaveBeenCalled());
    expect(setWindow.mock.calls).toEqual([[34, 102, 34, 102]]);

    socket.message({ type: "resize", data: { cols: 80, rows: 24 } });
    expect(setWindow).toHaveBeenLastCalledWith(24, 80, 24, 80);
  });

  it("runs the console through sudo with the password on stdin", async () => {
    const { client, shells } = consoleClient();
    const mock = await activated(client);
    disposals.push(...mock.disposals);
    await mock.ctx.settings.setHost(7, "dockerSudo", "password");
    await mock.ctx.settings.setHost(7, "dockerPath", "/opt/bin/docker");
    mock.ctx.ssh.resolveHost = (async () =>
      sshHost(7, { sudoPassword: "sudo-pw" })) as never;
    const socket = await openConsole(mock);
    socket.message({
      type: "connect",
      data: {
        hostConfig: { id: 7, ip: "10.0.0.7" },
        containerId: "abc123",
        shell: "bash",
      },
    });
    await until(() => socket.sent.some((m) => m.type === "connected"));
    const index = client.commands.findIndex((c) => c.includes("exec -it"));
    expect(client.commands[index]).toContain("script -qfec");
    expect(client.commands[index]).toContain("'/opt/bin/docker'");
    expect(client.options[index]).toEqual({});
    expect(shells[0].written[0]).toBe("sudo-pw\n");
    expect(client.commands.join("\n")).not.toContain("sudo-pw");
  });

  it("refuses a host id that resolves to another machine", async () => {
    const mock = await activated(consoleClient().client);
    disposals.push(...mock.disposals);
    const socket = await openConsole(mock);
    socket.message({
      type: "connect",
      data: { hostConfig: { id: 7, ip: "10.9.9.9" }, containerId: "abc123" },
    });
    await until(() => socket.sent.some((m) => m.type === "error"));
    expect(String(socket.sent[0].message)).toMatch(/Host mismatch/);
  });

  const open = {
    type: "connect",
    data: {
      hostConfig: { id: 7, ip: "10.0.0.7" },
      containerId: "abc123",
      shell: "bash",
    },
  };

  it("closes the login when the console cannot start", async () => {
    const { client } = consoleClient();
    const exec = client.exec.bind(client);
    client.exec = ((...args: Parameters<typeof exec>) => {
      if (!args[0].includes("exec -it")) return exec(...args);
      const callback = args[2] as (err: Error) => void;
      callback(new Error("no channel"));
      return client;
    }) as typeof client.exec;
    const mock = await activated(client);
    disposals.push(...mock.disposals);
    const socket = await openConsole(mock);
    socket.message(open);
    await until(() => client.ended);
    expect(socket.sent.find((m) => m.type === "error")?.message).toMatch(
      /no channel/,
    );
  });

  it("speaks to a Windows host without the Linux command prefix", async () => {
    const shells: FakeStream[] = [];
    const client = new FakeClient([
      [/cmd \/c ver/, { stdout: "Microsoft Windows [Version 10.0]" }],
      [/test -x \/bin\/bash/, { stdout: "yes\n" }],
      [/exec -it abc123 \/bin\/bash/, (stream) => shells.push(stream)],
    ]);
    const mock = await activated(client);
    disposals.push(...mock.disposals);
    const socket = await openConsole(mock);
    socket.message(open);
    await until(() => socket.sent.some((m) => m.type === "connected"));
    const docker = client.commands.filter((c) => c.includes("abc123"));
    expect(docker.length).toBeGreaterThan(0);
    for (const command of docker) expect(command).not.toContain("PATH=");
  });

  it("refuses a host with Docker switched off", async () => {
    const mock = await activated(consoleClient().client);
    disposals.push(...mock.disposals);
    await mock.ctx.settings.setHost(7, "enableDocker", false);
    const socket = await openConsole(mock);
    socket.message({
      type: "connect",
      data: { hostConfig: { id: 7, ip: "10.0.0.7" }, containerId: "abc123" },
    });
    await until(() => socket.sent.some((m) => m.type === "error"));
    expect(String(socket.sent[0].message)).toMatch(/not enabled/);
  });

  describe("recording", () => {
    async function connect(client: FakeClient) {
      const mock = await activated(client);
      disposals.push(...mock.disposals);
      const socket = await openConsole(mock);
      socket.message({
        type: "connect",
        data: {
          hostConfig: { id: 7, ip: "10.0.0.7" },
          containerId: "abc123",
          shell: "bash",
          cols: 100,
          rows: 30,
        },
      });
      return socket;
    }

    it("records the console", async () => {
      recording.policy = { on: true, required: false, typedKeys: true };
      const { client, shells } = consoleClient();
      const socket = await connect(client);
      await until(() => socket.sent.some((m) => m.type === "connected"));
      expect(socket.sent).toContainEqual({
        type: "recording",
        active: true,
        required: false,
      });
      shells[0].emit("data", Buffer.from("hello"));
      socket.message({ type: "input", data: "ls\n" });
      socket.message({ type: "resize", data: { cols: 90, rows: 20 } });
      const [made] = recording.made;
      expect(recording.asked).toEqual([[7]]);
      expect(made.subject).toMatchObject({
        hostId: 7,
        userId: "user-1",
        protocol: "docker",
        target: expect.stringMatching(/^abc123 on /),
      });
      expect(made.data).toContain('"o","hello"');
      expect(made.data).toContain('"i","ls\\n"');
      expect(made.data).toContain('"r","90x20"');
      socket.message({ type: "set_recording", data: { on: false } });
      await until(() => socket.sent.at(-1)?.active === false);
      expect(made.end).not.toBeNull();
    });

    it.each(["/web\n", "'/web'\r\n"])(
      "names the container %j",
      async (stdout) => {
        recording.policy = { on: true, required: false, typedKeys: false };
        const client = new FakeClient([
          [/inspect --format '{{.Name}}' abc123/, { stdout }],
          [/test -x \/bin\/bash/, { stdout: "yes\n" }],
        ]);
        await connect(client);
        await until(() => recording.made.length === 1);
        expect(recording.made[0].subject.target).toMatch(/^web on /);
      },
    );

    it("opens no console that can't be recorded and has to be", async () => {
      recording.require();
      recording.startFails = "diskFull";
      const { client, shells } = consoleClient();
      const socket = await connect(client);
      await until(() => socket.sent.some((m) => m.type === "error"));
      expect(socket.sent.find((m) => m.type === "error")).toMatchObject({
        code: "RECORDING_REQUIRED",
      });
      await until(() => client.ended);
      expect(shells).toEqual([]);
    });
  });
});
