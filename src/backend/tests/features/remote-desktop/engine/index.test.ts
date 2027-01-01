import { EventEmitter } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import {
  BuiltinEngine,
  builtinSessionId,
  rdpDrivePath,
} from "../../../../features/remote-desktop/engine/index.js";
import type { EngineWorker } from "../../../../features/remote-desktop/engine/session.js";
import type { ToWorker } from "../../../../features/remote-desktop/engine/messages.js";
import { DISPLAY_MAX_PAYLOAD } from "../../../../features/remote-desktop/engine/protocol.js";
import { TLS_NODE_SETTING } from "../../../../features/remote-desktop/engine/worker/node-tls.js";
import { RemoteSessions } from "../../../../features/remote-desktop/sessions.js";
import type { GuacamoleToken } from "../../../../features/remote-desktop/token-service.js";
import { recording } from "../../../fixtures/recording.js";

vi.mock("../../../../features/session-recording/policy.js", async (original) =>
  (await import("../../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../../features/session-recording/recorder.js", async () =>
  (await import("../../../fixtures/recording.js")).recorderMock(),
);

beforeEach(() => recording.reset());

class FakeWorker extends EventEmitter implements EngineWorker {
  posted: ToWorker[] = [];
  postMessage(message: ToWorker) {
    this.posted.push(message);
  }
  terminate() {}
}

class FakeSocket extends EventEmitter {
  readyState = 1;
  sent: string[] = [];
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
    this.emit("close");
  }
}

const log = { info: () => {}, warn: () => {}, error: () => {} };

function engine() {
  const workers: FakeWorker[] = [];
  const sessions = new RemoteSessions();
  const instance = new BuiltinEngine({
    log,
    sessions,
    module: async () => ({}) as WebAssembly.Module,
    spawn: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  return { instance, workers, sessions };
}

const meta = {
  termixConnectId: "c-1",
  hostId: 7,
  hostName: "box",
  ownerUserId: "user 1",
  protocol: "rdp" as const,
  tabInstanceId: null,
};

let open: BuiltinEngine[] = [];
afterEach(() => {
  for (const e of open) e.close();
  open = [];
});

describe("rdpDrivePath", () => {
  it("puts each user's drive in its own folder", () => {
    expect(rdpDrivePath("u/../1", { RDP_DRIVE_PATH: "/data/d" })).toBe(
      path.resolve("/data/d", "u____1"),
    );
    expect(rdpDrivePath("u1", { DATA_DIR: "/x" })).toBe(
      path.resolve("/x", "rdp-drive", "u1"),
    );
  });
});

describe("BuiltinEngine", () => {
  it("closes a display socket that sends a message over the cap", async () => {
    const { instance } = engine();
    open.push(instance);
    const token: GuacamoleToken = {
      connection: { type: "rdp", settings: { hostname: "h" } },
      termixMeta: meta,
    };
    const web = http.createServer();
    web.on("upgrade", (request, socket, head) =>
      instance.handleUpgrade(request, socket, head, token),
    );
    await new Promise<void>((r) => web.listen(0, "127.0.0.1", () => r()));
    try {
      const port = (web.address() as AddressInfo).port;
      const ws = new WebSocket(`ws://127.0.0.1:${port}/display`);
      await new Promise((r, j) => ws.once("open", r).once("error", j));
      const closed = new Promise<number>((r) => ws.once("close", r));
      ws.send("x".repeat(DISPLAY_MAX_PAYLOAD + 1));
      expect(await closed).toBe(1009);
    } finally {
      web.close();
    }
  });

  it("opens a host session under the id known at token time", async () => {
    const { instance, workers, sessions } = engine();
    open.push(instance);
    const token: GuacamoleToken = {
      connection: {
        type: "rdp",
        settings: { hostname: "h", "enable-drive": true },
      },
      termixMeta: meta,
    };
    const socket = new FakeSocket();
    const session = await instance.open(
      token,
      new URLSearchParams("width=800&height=600?"),
      socket,
    );
    expect(session?.id).toBe(builtinSessionId("c-1"));
    expect(instance.has("$c-1")).toBe(true);
    expect(sessions.byGuacamole("$c-1")?.hostId).toBe(7);
    const start = workers[0].posted[0];
    expect(start).toMatchObject({
      t: "start",
      config: {
        protocol: "rdp",
        settings: { width: "800", height: "600", "enable-drive": "true" },
      },
    });
    expect(start.t === "start" && start.config.drivePath).toContain("user_1");

    expect(instance.endSession("$c-1")).toBe(true);
    expect(instance.has("$c-1")).toBe(false);
    expect(sessions.byGuacamole("$c-1")).toBeNull();
  });

  it("joins viewers to a live session and refuses unknown ones", async () => {
    const { instance, workers } = engine();
    open.push(instance);
    await instance.open(
      { connection: { type: "vnc", settings: {} }, termixMeta: meta },
      new URLSearchParams(),
      new FakeSocket(),
    );
    const viewer = new FakeSocket();
    await instance.open(
      { connection: { join: "$c-1", readOnly: true, settings: {} } },
      new URLSearchParams(),
      viewer,
    );
    expect(workers[0].posted.at(-1)).toMatchObject({
      t: "join",
      owner: false,
      readOnly: true,
    });

    const stranger = new FakeSocket();
    const result = await instance.open(
      { connection: { join: "$nope", settings: {} } },
      new URLSearchParams(),
      stranger,
    );
    expect(result).toBeNull();
    expect(stranger.sent[0]).toContain("5.error");
    expect(stranger.readyState).toBe(3);
  });

  it.each(["vnc", "rdp"] as const)(
    "never lets a client pick the program that does the %s encryption",
    async (type) => {
      const { instance, workers } = engine();
      open.push(instance);
      await instance.open(
        {
          connection: {
            type,
            settings: { [TLS_NODE_SETTING]: "/bin/sh" },
          },
          termixMeta: meta,
        },
        new URLSearchParams({ [TLS_NODE_SETTING]: "/bin/sh" }),
        new FakeSocket(),
      );
      const start = JSON.stringify(workers[0].posted);
      expect(start).toContain(`"${TLS_NODE_SETTING}":""`);
      expect(start).not.toContain("/bin/sh");
    },
  );

  describe("a session that never starts", () => {
    const token: GuacamoleToken = {
      connection: { type: "rdp", settings: { hostname: "h" } },
      termixMeta: meta,
    };
    const start = async (
      module: () => Promise<WebAssembly.Module>,
      socket: FakeSocket,
    ) => {
      const sessions = new RemoteSessions();
      const tunnel = vi.fn();
      sessions.park("c-1", [tunnel]);
      const spawn = vi.fn(() => new FakeWorker());
      const instance = new BuiltinEngine({ log, sessions, module, spawn });
      open.push(instance);
      const session = await instance
        .open(token, new URLSearchParams(), socket)
        .catch(() => "failed");
      return { session, spawn, tunnel };
    };

    it("starts nothing for a page that left while it got ready", async () => {
      const socket = new FakeSocket();
      const { session, spawn, tunnel } = await start(async () => {
        socket.close();
        return {} as WebAssembly.Module;
      }, socket);
      expect(session).toBeNull();
      expect(spawn).not.toHaveBeenCalled();
      expect(tunnel).toHaveBeenCalledOnce();
    });

    it("lets go of its tunnel when the engine can't load", async () => {
      const { session, tunnel } = await start(async () => {
        throw new Error("no engine");
      }, new FakeSocket());
      expect(session).toBe("failed");
      expect(tunnel).toHaveBeenCalledOnce();
    });
  });

  it("refuses an unknown protocol", async () => {
    const { instance } = engine();
    open.push(instance);
    const socket = new FakeSocket();
    const result = await instance.open(
      { connection: { type: "ssh" as never, settings: {} } },
      new URLSearchParams(),
      socket,
    );
    expect(result).toBeNull();
    expect(socket.sent[0]).toContain("5.error");
  });
});

describe("recording", () => {
  type Token = Partial<GuacamoleToken>;
  const start = async (token: Token = {}, policy = { on: true }) => {
    Object.assign(recording.policy, policy);
    const made = engine();
    open.push(made.instance);
    const socket = new FakeSocket();
    const session = await made.instance.open(
      {
        connection: { type: "rdp", settings: {} },
        termixMeta: meta,
        ...token,
      } as GuacamoleToken,
      new URLSearchParams(),
      socket,
    );
    const states = () =>
      socket.sent.filter((data) => data.startsWith("16.termix-recording"));
    return { ...made, socket, session, states };
  };

  it.each(["rdp", "vnc", "ard", "telnet", "rustdesk"] as const)(
    "records %s from the start",
    async (protocol) => {
      const type = protocol === "ard" ? "vnc" : protocol;
      const { instance, workers, states } = await start({
        connection: { type, settings: {} },
        termixMeta: { ...meta, protocol },
      });
      expect(states()).toEqual(["16.termix-recording,1.1,1.0,0.;"]);
      workers[0].emit("message", { t: "out", data: "4.size,1.0;" });
      workers[0].emit("message", { t: "out", data: "secret", to: "someone" });
      instance.endSession("$c-1");
      const [made] = recording.made;
      expect(made.subject).toEqual({
        hostId: 7,
        target: "box",
        userId: "user 1",
        protocol,
        format: "guacamole",
      });
      expect(made.data).toBe("4.size,1.0;");
      await vi.waitFor(() => expect(made.end).not.toBeNull());
    },
  );

  it("asks a RustDesk device for whole pictures while it records", async () => {
    vi.useFakeTimers();
    try {
      const { workers } = await start({
        connection: { type: "rustdesk", settings: {} },
      });
      const refreshes = () =>
        workers[0].posted.filter((m) => m.t === "refresh").length;
      vi.advanceTimersByTime(29_000);
      expect(refreshes()).toBe(0);
      vi.advanceTimersByTime(2_000);
      expect(refreshes()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("records a Quick Connect under its address", async () => {
    await start({
      connection: { type: "vnc", settings: { hostname: "10.0.0.9" } },
      termixMeta: undefined,
      userId: "u2",
      protocol: "ard",
    });
    expect(recording.asked).toEqual([[null, undefined]]);
    expect(recording.made[0].subject).toMatchObject({
      hostId: null,
      target: "10.0.0.9:5900",
      userId: "u2",
      protocol: "ard",
    });
  });

  it("names a RustDesk Quick Connect by its ID", async () => {
    await start({
      connection: { type: "rustdesk", settings: { "rustdesk-id": "422251" } },
      termixMeta: undefined,
      userId: "u2",
    });
    expect(recording.made[0].subject.target).toBe("422251");
  });

  it.each([
    ["a recording that can't start", () => (recording.startFails = "diskFull")],
    ["settings that can't be read", () => (recording.policyFails = true)],
  ])("refuses a required session with %s", async (_name, breakIt) => {
    breakIt();
    const { session, socket, workers } = await start({}, {
      on: true,
      required: true,
    } as never);
    expect(session).toBeNull();
    expect(socket.sent[0]).toContain("5.error");
    expect(socket.sent[0]).toContain("requires recording");
    expect(workers).toEqual([]);
  });

  it("refuses a token that names nobody", async () => {
    const { session } = await start(
      { termixMeta: undefined, userId: undefined },
      { on: false },
    );
    expect(session).toBeNull();
  });

  it("goes on without a recording that can't start when none is required", async () => {
    recording.startFails = "diskFull";
    const { session, states } = await start();
    expect(session).not.toBeNull();
    expect(states()).toEqual(["16.termix-recording,1.0,1.0,8.diskFull;"]);
  });

  it("says when a recording is cut short, and ends a required session", async () => {
    const free = await start();
    recording.made[0].cut("tooSlow");
    expect(free.states().at(-1)).toBe("16.termix-recording,1.0,1.0,7.tooSlow;");
    expect(free.instance.has("$c-1")).toBe(true);

    recording.reset();
    const forced = await start({}, { on: true, required: true } as never);
    recording.made[0].cut("diskFull");
    expect(forced.instance.has("$c-1")).toBe(false);
    expect(forced.socket.sent.at(-1)).toContain("requires recording");
  });

  it("marks what still runs as stopped when Termix stops", async () => {
    const { instance, workers } = await start();
    workers[0].emit("message", { t: "out", data: "x" });
    instance.close();
    await vi.waitFor(() =>
      expect(recording.made[0].end).toEqual({ cutShort: "stopped" }),
    );
  });

  it("keeps mouse and keys only as chosen", async () => {
    const settings = {
      "recording-exclude-output": "true",
      "recording-exclude-mouse": "true",
      "recording-include-keys": "false",
    };
    const input = "5.mouse,1.5,1.6,1.0;3.key,2.97,1.1;";
    const run = async (policy: object) => {
      recording.reset();
      const { socket, workers, instance } = await start(
        { connection: { type: "rdp", settings } },
        policy as never,
      );
      workers[0].emit("message", { t: "out", data: "4.size,1.0;" });
      socket.emit("message", input);
      instance.endSession("$c-1");
      await vi.waitFor(() =>
        expect(
          recording.made[0].discarded || recording.made[0].end,
        ).toBeTruthy(),
      );
      return recording.made[0];
    };
    expect((await run({ on: true })).discarded).toBe(true);
    expect(recording.asked).toEqual([[7, "false"]]);
    expect((await run({ on: true, typedKeys: true })).data).toMatch(
      /^3\.key,2\.97,1\.1,\d+\.\d+;$/,
    );
    expect((await run({ on: true, required: true })).data).toMatch(
      /^4\.size,1\.0;5\.mouse,1\.5,1\.6,1\.0,\d+\.\d+;$/,
    );
  });

  it("starts and stops partway through for the owner only", async () => {
    const { instance, workers } = await start({}, { on: false });
    const worker = workers[0];
    expect(instance.recordingState("$c-1", "someone else")).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(instance.recordingState("$nope", "user 1")).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(instance.recordingState("$c-1", "user 1")).toEqual({
      ok: true,
      recording: false,
      required: false,
    });

    const started = instance.setRecording("$c-1", "user 1", true);
    await vi.waitFor(() =>
      expect(worker.posted.some((m) => m.t === "snapshot")).toBe(true),
    );
    worker.emit("message", { t: "snapshot", data: "4.size,1.0;" });
    worker.emit("message", { t: "out", data: "next" });
    await expect(started).resolves.toMatchObject({ ok: true, recording: true });
    expect(instance.isRecordingSession("$c-1")).toBe(true);
    await expect(
      instance.setRecording("$c-1", "user 1", false),
    ).resolves.toMatchObject({ ok: true, recording: false });
    expect(recording.made[0]).toMatchObject({
      data: "4.size,1.0;next",
      end: {},
    });
    instance.endSession("$c-1");
    expect(recording.made).toHaveLength(1);
  });

  it("adds a full picture now and then, to seek to", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { workers } = await start();
      const [worker] = workers;
      const asked = () =>
        worker.posted.filter((m) => m.t === "snapshot").length;
      const draw = (size: number) =>
        worker.emit("message", { t: "out", data: "x".repeat(size) });
      const MB = 1024 * 1024;
      draw(5 * MB);
      expect(asked()).toBe(0);
      vi.advanceTimersByTime(11_000);
      draw(1);
      draw(1);
      expect(asked()).toBe(1);
      worker.emit("message", { t: "snapshot", data: "y".repeat(MB) });
      expect(recording.made[0].data.slice(5 * MB, 5 * MB + 22)).toBe(
        "xx15.termix-keyframe;y",
      );
      // A screen that takes more space comes less often.
      vi.advanceTimersByTime(11_000);
      draw(5 * MB);
      expect(asked()).toBe(1);
      draw(3 * MB);
      expect(asked()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps nothing when the session ends before its first picture", async () => {
    const { instance, workers } = await start({}, { on: false });
    const started = instance.setRecording("$c-1", "user 1", true);
    await vi.waitFor(() =>
      expect(workers[0].posted.some((m) => m.t === "snapshot")).toBe(true),
    );
    instance.endSession("$c-1");
    await expect(started).resolves.toMatchObject({ ok: false, status: 409 });
    expect(recording.made[0].discarded).toBe(true);
  });

  it("never stops a required one", async () => {
    const { instance } = await start({}, { on: true, required: true } as never);
    await expect(
      instance.setRecording("$c-1", "user 1", false),
    ).resolves.toMatchObject({ ok: false, status: 409 });
    expect(instance.isRecordingSession("$c-1")).toBe(true);
  });
});
