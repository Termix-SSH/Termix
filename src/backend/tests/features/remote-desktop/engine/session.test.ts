import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EngineSession,
  type EngineWorker,
  type UserSocket,
} from "../../../../features/remote-desktop/engine/session.js";
import type {
  FromWorker,
  ToWorker,
} from "../../../../features/remote-desktop/engine/messages.js";

class FakeSocket extends EventEmitter implements UserSocket {
  readyState = 1;
  sent: string[] = [];
  closed: [number?, string?] | null = null;
  send(data: string) {
    this.sent.push(data);
  }
  close(code?: number, reason?: string) {
    this.readyState = 3;
    this.closed = [code, reason];
    this.emit("close");
  }
  client(data: string) {
    this.emit("message", Buffer.from(data));
  }
}

class FakeWorker extends EventEmitter implements EngineWorker {
  posted: ToWorker[] = [];
  terminated = false;
  postMessage(message: ToWorker) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  reply(message: FromWorker) {
    this.emit("message", message);
  }
  inputs() {
    return this.posted.filter((m) => m.t === "input");
  }
}

function make() {
  const worker = new FakeWorker();
  const onEnd = vi.fn();
  const session = new EngineSession({
    config: { protocol: "vnc", settings: {} },
    worker,
    log: () => {},
    onEnd,
  });
  return { worker, session, onEnd };
}

let sessions: EngineSession[] = [];
afterEach(() => {
  for (const session of sessions) session.end();
  sessions = [];
  vi.useRealTimers();
});

describe("EngineSession", () => {
  it("starts the worker and sends the connection id first", () => {
    const { worker, session } = make();
    sessions.push(session);
    const owner = new FakeSocket();
    session.attach(owner, { owner: true, readOnly: false });
    expect(worker.posted[0]).toMatchObject({ t: "start" });
    expect(worker.posted[1]).toMatchObject({ t: "join", owner: true });
    expect(owner.sent[0]).toBe(`0.,${session.id.length}.${session.id};`);
  });

  it("uses a given id", () => {
    const worker = new FakeWorker();
    const session = new EngineSession({
      id: "$fixed",
      config: { protocol: "rdp", settings: {} },
      worker,
      log: () => {},
    });
    sessions.push(session);
    expect(session.id).toBe("$fixed");
  });

  it("routes worker output to everyone, one user, or all but one", () => {
    const { worker, session } = make();
    sessions.push(session);
    const a = new FakeSocket();
    const b = new FakeSocket();
    const ida = session.attach(a, { owner: true, readOnly: false });
    session.attach(b, { owner: false, readOnly: true });
    worker.reply({ t: "out", data: "all;" });
    worker.reply({ t: "out", data: "only-a;", to: ida });
    worker.reply({ t: "out", data: "not-a;", except: ida });
    // The owner also hears the view only state first.
    expect(a.sent[1]).toBe("16.termix-view-only,1.0;");
    expect(a.sent.slice(2)).toEqual(["all;", "only-a;"]);
    expect(b.sent.slice(1)).toEqual(["all;", "not-a;"]);
  });

  it("drops everything but acks from a read-only viewer", () => {
    const { worker, session } = make();
    sessions.push(session);
    session.attach(new FakeSocket(), { owner: true, readOnly: false });
    const viewer = new FakeSocket();
    session.attach(viewer, { owner: false, readOnly: true });
    viewer.client(
      "5.mouse,1.1,1.2,1.1;3.key,2.97,1.1;4.size,3.800,3.600;9.clipboard,1.1,10.text/plain;4.sync,3.123;",
    );
    expect(worker.inputs().map((m) => m.t === "input" && m.opcode)).toEqual([
      "sync",
    ]);
  });

  it("drops the owner's input while view only, and only the owner can switch it", () => {
    const worker = new FakeWorker();
    const session = new EngineSession({
      config: { protocol: "rdp", settings: {} },
      worker,
      log: () => {},
      viewOnly: true,
    });
    sessions.push(session);
    const owner = new FakeSocket();
    session.attach(owner, { owner: true, readOnly: false });
    expect(owner.sent[1]).toBe("16.termix-view-only,1.1;");
    owner.client("3.key,2.97,1.1;4.size,3.800,3.600;");
    expect(worker.inputs().map((m) => m.t === "input" && m.opcode)).toEqual([
      "size",
    ]);
    const viewer = new FakeSocket();
    session.attach(viewer, { owner: false, readOnly: false });
    viewer.client("16.termix-view-only,1.0;");
    expect(session.viewOnly).toBe(true);
    owner.client("16.termix-view-only,1.0;3.key,2.97,1.1;");
    expect(session.viewOnly).toBe(false);
    expect(owner.sent.at(-1)).toBe("16.termix-view-only,1.0;");
    expect(worker.inputs().map((m) => m.t === "input" && m.opcode)).toEqual([
      "size",
      "key",
    ]);
  });

  it("passes a read-write viewer's input on", () => {
    const { worker, session } = make();
    sessions.push(session);
    session.attach(new FakeSocket(), { owner: true, readOnly: false });
    const viewer = new FakeSocket();
    session.attach(viewer, { owner: false, readOnly: false });
    viewer.client("3.key,2.97,1.1;");
    expect(worker.inputs()).toHaveLength(1);
  });

  it("answers the tunnel ping itself", () => {
    const { worker, session } = make();
    sessions.push(session);
    const owner = new FakeSocket();
    session.attach(owner, { owner: true, readOnly: false });
    owner.client("0.,4.ping,3.555;");
    expect(owner.sent.at(-1)).toBe("0.,4.ping,3.555;");
    expect(worker.inputs()).toHaveLength(0);
  });

  it("ends for everyone when the owner leaves", () => {
    const { worker, session, onEnd } = make();
    const owner = new FakeSocket();
    const viewer = new FakeSocket();
    session.attach(owner, { owner: true, readOnly: false });
    session.attach(viewer, { owner: false, readOnly: true });
    owner.close();
    expect(viewer.closed).not.toBeNull();
    expect(worker.posted.at(-1)).toEqual({ t: "stop" });
    expect(onEnd).toHaveBeenCalledOnce();
  });

  const visitor = (readOnly = true) => ({
    shareId: "s1",
    sessionId: "x",
    protocol: "vnc",
    readOnly,
    viewer: { userId: null, label: "Guest" },
    entered: vi.fn<(close: () => void) => void>(),
    left: vi.fn(),
  });

  it("only drops a viewer that leaves or is cut off", () => {
    const { worker, session } = make();
    sessions.push(session);
    const owner = new FakeSocket();
    const viewer = new FakeSocket();
    const visit = visitor();
    session.attach(owner, { owner: true, readOnly: false });
    session.attach(viewer, { owner: false, readOnly: true, visit });
    visit.entered.mock.calls[0][0]();
    expect(viewer.closed).not.toBeNull();
    expect(visit.left).toHaveBeenCalled();
    expect(owner.closed).toBeNull();
    expect(worker.posted.at(-1)).toMatchObject({ t: "leave" });
  });

  it("takes nothing from a viewer that was cut off", () => {
    const { worker, session } = make();
    sessions.push(session);
    const viewer = new FakeSocket();
    const visit = visitor(false);
    session.attach(new FakeSocket(), { owner: true, readOnly: false });
    session.attach(viewer, { owner: false, readOnly: false, visit });
    visit.entered.mock.calls[0][0]();
    viewer.client("3.key,2.97,1.1;");
    expect(worker.inputs()).toEqual([]);
  });

  it("keeps the clipboard, files and size from a viewer in control", () => {
    const { worker, session } = make();
    sessions.push(session);
    session.attach(new FakeSocket(), { owner: true, readOnly: false });
    const viewer = new FakeSocket();
    session.attach(viewer, { owner: false, readOnly: false });
    viewer.client(
      "4.size,3.800,3.600;9.clipboard,1.1,10.text/plain;4.blob,1.1,4.QQ==;3.end,1.1;4.file,1.2,1.a,1.b;3.put,1.0,1.3,1.a,2./b;3.get,1.0,1./;4.argv,1.4,1.a,16.rustdesk-display;5.mouse,1.1,1.2,1.0;",
    );
    expect(worker.inputs().map((m) => m.t === "input" && m.opcode)).toEqual([
      "mouse",
    ]);
    // A whole picture is all a viewer may ask for, even one that only watches.
    viewer.client("4.argv,1.5,10.text/plain,16.rustdesk-refresh;");
    expect(worker.posted.at(-1)).toEqual({ t: "refresh" });
  });

  it("skips a slow viewer ahead instead of piling up", () => {
    vi.useFakeTimers();
    const { worker, session } = make();
    sessions.push(session);
    const owner = new FakeSocket();
    const viewer = Object.assign(new FakeSocket(), { bufferedAmount: 0 });
    session.attach(owner, { owner: true, readOnly: false });
    session.attach(viewer, { owner: false, readOnly: true });
    viewer.bufferedAmount = 5 * 1024 * 1024;
    worker.reply({ t: "out", data: "a" });
    viewer.bufferedAmount = 0;
    worker.reply({ t: "out", data: "b" });
    expect(owner.sent.slice(-2)).toEqual(["a", "b"]);
    expect(viewer.sent).not.toContain("a");
    // A partial screen is no use, so it waits for a whole one.
    expect(viewer.sent).not.toContain("b");
    vi.advanceTimersByTime(5000);
    expect(worker.posted.at(-1)).toMatchObject({ t: "join", owner: false });
    worker.reply({ t: "out", data: "c" });
    expect(viewer.sent).toContain("c");
  });

  it("leaves out sound a slow browser has no room for, never the picture", () => {
    const { worker, session } = make();
    sessions.push(session);
    const owner = Object.assign(new FakeSocket(), { bufferedAmount: 0 });
    session.attach(owner, { owner: true, readOnly: false });
    owner.bufferedAmount = 1024 * 1024;
    worker.reply({ t: "out", data: "sound", skippable: true });
    worker.reply({ t: "out", data: "picture" });
    owner.bufferedAmount = 0;
    worker.reply({ t: "out", data: "more sound", skippable: true });
    expect(owner.sent.slice(-2)).toEqual(["picture", "more sound"]);
  });

  it("ends before an owner who takes nothing fills the memory", () => {
    const { worker, session, onEnd } = make();
    const owner = Object.assign(new FakeSocket(), { bufferedAmount: 0 });
    session.attach(owner, { owner: true, readOnly: false });
    owner.bufferedAmount = 200 * 1024 * 1024;
    worker.reply({ t: "out", data: "a" });
    expect(owner.sent.at(-1)).toContain("too slow");
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("tells a viewer only that it ended, never why", () => {
    const { worker, session } = make();
    const owner = new FakeSocket();
    const viewer = new FakeSocket();
    const visit = visitor();
    session.attach(owner, { owner: true, readOnly: false });
    session.attach(viewer, { owner: false, readOnly: true, visit });
    worker.reply({
      t: "error",
      message: "No route to 10.0.0.9",
      status: 0x203,
    });
    expect(owner.sent.join("")).toContain("10.0.0.9");
    expect(viewer.sent.join("")).toContain("5.error");
    expect(viewer.sent.join("") + viewer.closed?.[1]).not.toContain("10.0.0.9");
    expect(visit.left).toHaveBeenCalled();
  });

  it("sends the engine error to the owner and closes", () => {
    const { worker, session, onEnd } = make();
    const owner = new FakeSocket();
    session.attach(owner, { owner: true, readOnly: false });
    worker.reply({ t: "error", message: "Bad login", status: 0x301 });
    expect(owner.sent).toContain("5.error,9.Bad login,3.769;");
    expect(owner.closed).not.toBeNull();
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("says it was memory when the worker ran out", () => {
    const { worker, session } = make();
    const owner = new FakeSocket();
    session.attach(owner, { owner: true, readOnly: false });
    worker.emit(
      "error",
      Object.assign(new Error("heap"), { code: "ERR_WORKER_OUT_OF_MEMORY" }),
    );
    expect(owner.sent.join("")).toContain("used too much memory");
  });

  it("sends nop and closes users that went quiet", () => {
    vi.useFakeTimers();
    const { session } = make();
    sessions.push(session);
    const owner = new FakeSocket();
    session.attach(owner, { owner: true, readOnly: false });
    vi.advanceTimersByTime(5000);
    expect(owner.sent.at(-1)).toBe("3.nop;");
    vi.advanceTimersByTime(25000);
    expect(owner.closed).toBeNull();
    vi.advanceTimersByTime(10000);
    expect(owner.closed).not.toBeNull();
  });

  it("keeps a user whose socket answers pings, like a hidden browser tab", () => {
    vi.useFakeTimers();
    const { session } = make();
    sessions.push(session);
    const owner = new FakeSocket();
    const ping = vi.fn(() => owner.emit("pong"));
    Object.assign(owner, { ping });
    session.attach(owner, { owner: true, readOnly: false });
    vi.advanceTimersByTime(120000);
    expect(ping).toHaveBeenCalled();
    expect(owner.closed).toBeNull();
  });

  it("refuses a bad instruction", () => {
    const { session } = make();
    sessions.push(session);
    const owner = new FakeSocket();
    session.attach(owner, { owner: true, readOnly: false });
    owner.client("zz.a;");
    expect(owner.sent.at(-1)).toContain("5.error");
    expect(owner.closed).not.toBeNull();
  });
});
