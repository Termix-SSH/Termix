import fs from "node:fs";
import { EventEmitter } from "node:events";
import { EngineSession } from "../../../../../features/remote-desktop/engine/session.js";
import type { ToWorker } from "../../../../../features/remote-desktop/engine/messages.js";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { wasmBytes } from "../wasm-bytes.js";
import { EngineCore } from "../../../../../features/remote-desktop/engine/worker/core.js";
import {
  loadWasm,
  type Wasm,
} from "../../../../../features/remote-desktop/engine/worker/wasm.js";
import type {
  RemoteClient,
  RemoteHost,
} from "../../../../../features/remote-desktop/engine/worker/remote.js";
import type { FromWorker } from "../../../../../features/remote-desktop/engine/messages.js";
import { bytesSource } from "../../../../../features/remote-desktop/engine/worker/outgoing.js";
import {
  DriveFolder,
  STREAM_INDEX_MIMETYPE,
} from "../../../../../features/remote-desktop/engine/worker/filesystem.js";

let wasm: Wasm;
beforeAll(() => {
  wasm = loadWasm(new WebAssembly.Module(wasmBytes as BufferSource));
});

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});

function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drive-"));
  dirs.push(dir);
  return dir;
}

function setup(settings: Record<string, string> = {}, drivePath?: string) {
  const posted: FromWorker[] = [];
  let host!: RemoteHost;
  const client: RemoteClient = {
    start: vi.fn(),
    mouse: vi.fn(),
    key: vi.fn(),
    resize: vi.fn(),
    clipboard: vi.fn(),
    microphone: vi.fn(),
    stop: vi.fn(),
  };
  const core = new EngineCore({ post: (m) => posted.push(m) }, wasm, {
    rdp: (h) => {
      host = h;
      return client;
    },
  });
  core.handle({ t: "start", config: { protocol: "rdp", settings, drivePath } });
  core.handle({ t: "join", user: "owner", owner: true, readOnly: false });
  const to = (user: string) =>
    posted
      .filter((m) => m.t === "out" && m.to === user)
      .map((m) => (m as { data: string }).data)
      .join("");
  return { core, client, posted, host: () => host, to };
}

const input = (
  core: EngineCore,
  user: string,
  opcode: string,
  ...args: string[]
) => core.handle({ t: "input", user, opcode, args });

describe("who draws the picture", () => {
  afterEach(() => vi.useRealTimers());

  function drawing(drawsHere = false) {
    vi.useFakeTimers();
    const made = setup();
    const drawHere = vi.fn();
    const state = { here: drawsHere };
    Object.assign(made.client, {
      drawHere,
      drawsHere: () => state.here,
      acked: vi.fn(),
    });
    made.host().ready();
    return { ...made, drawHere, state };
  }
  const snapshots = (posted: FromWorker[]) =>
    posted.filter((m) => m.t === "snapshot").length;

  it("draws here for viewers and recordings, and hands back a bit later", () => {
    const { core, drawHere } = drawing();
    core.handle({ t: "join", user: "viewer", owner: false, readOnly: true });
    expect(drawHere).toHaveBeenLastCalledWith(true);
    core.handle({ t: "recording", on: true });
    core.handle({ t: "leave", user: "viewer" });
    vi.advanceTimersByTime(5000);
    expect(drawHere).not.toHaveBeenCalledWith(false);
    core.handle({ t: "recording", on: false });
    vi.advanceTimersByTime(2000);
    expect(drawHere).not.toHaveBeenCalledWith(false);
    vi.advanceTimersByTime(2000);
    expect(drawHere).toHaveBeenLastCalledWith(false);
  });

  it("starts plain when a recording runs from the first moment", () => {
    const drawHere = vi.fn();
    const client = { start: vi.fn(), stop: vi.fn(), drawHere };
    const core = new EngineCore({ post: () => {} }, wasm, {
      rdp: () => client as unknown as RemoteClient,
    });
    core.handle({ t: "recording", on: true });
    core.handle({ t: "start", config: { protocol: "rdp", settings: {} } });
    expect(drawHere).toHaveBeenCalledWith(true);
    expect(drawHere.mock.invocationCallOrder[0]).toBeLessThan(
      client.start.mock.invocationCallOrder[0],
    );
  });

  it("waits for the picture before it answers a snapshot", () => {
    const { core, drawHere, host, posted, state } = drawing();
    core.handle({ t: "snapshot" });
    core.handle({ t: "snapshot" });
    expect(drawHere).toHaveBeenLastCalledWith(true);
    expect(snapshots(posted)).toBe(0);
    state.here = true;
    host().drawn();
    host().drawn();
    expect(snapshots(posted)).toBe(1);
    core.handle({ t: "snapshot" });
    expect(snapshots(posted)).toBe(2);
  });

  it("answers a snapshot anyway when no picture comes or the session ends", () => {
    const { core, posted } = drawing();
    core.handle({ t: "snapshot" });
    vi.advanceTimersByTime(6000);
    expect(snapshots(posted)).toBe(1);
    core.handle({ t: "snapshot" });
    core.handle({ t: "stop" });
    expect(snapshots(posted)).toBe(2);
  });

  it("passes on what the owner's browser answers, not a viewer's", () => {
    const { core, client } = drawing();
    core.handle({ t: "join", user: "viewer", owner: false, readOnly: false });
    input(core, "viewer", "ack", "3", "1", "0");
    input(core, "owner", "ack", "3", "2", "0");
    expect(client.acked).toHaveBeenCalledOnce();
    expect(client.acked).toHaveBeenCalledWith(3, "2", 0);
  });

  it("sends the owner's graphics to nobody else", () => {
    const { core, host, to } = drawing();
    core.handle({ t: "join", user: "viewer", owner: false, readOnly: false });
    host().toOwner("5.video;");
    host().out.flush();
    expect(to("owner")).toContain("5.video;");
    expect(to("viewer")).not.toContain("5.video;");
  });
});

describe("EngineCore", () => {
  it("passes input to the client and resizes only for the owner", () => {
    const { core, client } = setup();
    core.handle({ t: "join", user: "viewer", owner: false, readOnly: false });
    input(core, "owner", "key", "97", "1");
    input(core, "owner", "mouse", "1", "2", "1");
    input(core, "viewer", "size", "800", "600");
    input(core, "owner", "size", "800", "600", "120");
    expect(client.key).toHaveBeenCalledWith(97, true);
    expect(client.mouse).toHaveBeenCalledWith(1, 2, 1);
    expect(client.resize).toHaveBeenCalledOnce();
    expect(client.resize).toHaveBeenCalledWith(800, 600, 120);
  });

  it("passes 0 for a size with no dpi, so the client keeps its own", () => {
    const { core, client } = setup();
    input(core, "owner", "size", "800", "600");
    expect(client.resize).toHaveBeenCalledWith(800, 600, 0);
  });

  it("pastes clipboard text from a client stream", () => {
    const { core, client } = setup();
    input(core, "owner", "clipboard", "5", "text/plain");
    input(core, "owner", "blob", "5", Buffer.from("héllo").toString("base64"));
    input(core, "owner", "end", "5");
    expect(client.clipboard).toHaveBeenCalledWith("héllo");
  });

  it("normalizes clipboard line endings both ways", async () => {
    const { core, client, host, posted } = setup({
      "normalize-clipboard": "windows",
    });
    input(core, "owner", "clipboard", "5", "text/plain");
    input(core, "owner", "blob", "5", Buffer.from("a\nb").toString("base64"));
    input(core, "owner", "end", "5");
    expect(client.clipboard).toHaveBeenCalledWith("a\r\nb");
    host().clipboard("c\nd");
    await new Promise((r) => setImmediate(r));
    expect(JSON.stringify(posted)).toContain(
      Buffer.from("c\r\nd").toString("base64"),
    );
    // Never to everyone, which is what a recording keeps.
    const copied = posted.filter(
      (m) => m.t === "out" && m.data.includes("clipboard"),
    );
    expect(copied).toEqual([expect.objectContaining({ to: "owner" })]);
  });

  it("copies the remote clipboard to the owner only", () => {
    const { core, host, to } = setup();
    core.handle({ t: "join", user: "viewer", owner: false, readOnly: false });
    host().clipboard("secret");
    expect(to("owner")).toContain("clipboard");
    expect(to("viewer")).not.toContain("clipboard");
  });

  it("doesn't send text the page could never hold", () => {
    const { host, posted, to } = setup();
    host().clipboard("a".repeat(17 * 1024 * 1024));
    expect(to("owner")).not.toContain("clipboard");
    expect(JSON.stringify(posted)).toContain("too large to send");
  });

  it("keeps a whole upload and removes half of one", () => {
    const dir = tmp();
    const { core } = setup({}, dir);
    const half = Buffer.from("half").toString("base64");
    for (const [stream, name] of ["whole", "half"].entries()) {
      input(core, "owner", "file", String(stream), "text/plain", name);
      input(core, "owner", "blob", String(stream), half);
    }
    input(core, "owner", "end", "0");
    core.handle({ t: "stop" });
    expect(fs.readFileSync(path.join(dir, "whole"), "utf8")).toBe("half");
    expect(fs.existsSync(path.join(dir, "half"))).toBe(false);
  });

  it("sends more of a download only when its owner asks", () => {
    const { core, host, to } = setup();
    core.handle({ t: "join", user: "viewer", owner: false, readOnly: false });
    host().sendFile("a.bin", "x", bytesSource(Buffer.alloc(400_000)));
    const before = to("owner");
    input(core, "viewer", "ack", "1", "OK", "0");
    expect(to("owner")).toBe(before);
    input(core, "owner", "ack", "1", "OK", "0");
    expect(to("owner").length).toBeGreaterThan(before.length);
  });

  it("honors disable-paste and disable-copy", async () => {
    const { core, client, host, posted } = setup({
      "disable-paste": "true",
      "disable-copy": "true",
    });
    input(core, "owner", "clipboard", "5", "text/plain");
    input(core, "owner", "end", "5");
    expect(client.clipboard).not.toHaveBeenCalled();
    host().clipboard("secret");
    await new Promise((r) => setImmediate(r));
    expect(JSON.stringify(posted)).not.toContain("clipboard");
  });

  it("lists the drive and streams a file to the owner only", () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, "a.txt"), "hello");
    const { core, host, to } = setup({ "enable-drive": "true" }, dir);
    host().ready();
    expect(to("owner")).toContain("10.filesystem,1.1,12.Shared Drive;");

    const sent = () => to("owner").length;
    const ackLast = () => {
      const bodies = [...to("owner").matchAll(/4\.body,1\.1,\d+\.(\d+),/g)];
      const stream = bodies[bodies.length - 1][1];
      input(core, "owner", "ack", stream, "OK", "0");
    };

    // The browser attaches its reader only after the body, so nothing else
    // may come before its ack.
    let before = sent();
    input(core, "owner", "get", "1", "/");
    expect(to("owner").slice(before)).toMatch(/^4\.body,[^;]*;$/);
    expect(to("owner").slice(before)).toContain(STREAM_INDEX_MIMETYPE);
    before = sent();
    ackLast();
    expect(to("owner").slice(before)).toContain(
      Buffer.from('{"/a.txt"').toString("base64").slice(0, 8),
    );
    ackLast();
    expect(to("owner")).toMatch(/3\.end,\d+\.\d+;$/);

    before = sent();
    input(core, "owner", "get", "1", "/a.txt");
    expect(to("owner").slice(before)).not.toContain("blob");
    ackLast();
    expect(to("owner")).toContain(Buffer.from("hello").toString("base64"));

    core.handle({ t: "join", user: "viewer", owner: false, readOnly: true });
    input(core, "viewer", "get", "1", "/a.txt");
    expect(to("viewer")).not.toContain("body");
  });

  it("takes uploads into the drive and refuses paths outside it", () => {
    const dir = tmp();
    const { core, to } = setup({ "enable-drive": "true" }, dir);
    input(core, "owner", "file", "3", "application/octet-stream", "up.txt");
    input(core, "owner", "blob", "3", Buffer.from("data").toString("base64"));
    input(core, "owner", "end", "3");
    expect(fs.readFileSync(path.join(dir, "up.txt"), "utf8")).toBe("data");

    input(
      core,
      "owner",
      "put",
      "1",
      "4",
      "application/octet-stream",
      "/../escape.txt",
    );
    expect(to("owner")).toContain("3.ack,1.4,");
    expect(fs.existsSync(path.join(dir, "..", "escape.txt"))).toBe(false);
  });

  it("refuses uploads with disable-upload or no drive", () => {
    const { core, to } = setup();
    input(core, "owner", "file", "3", "application/octet-stream", "up.txt");
    expect(to("owner")).toContain(
      "3.ack,1.3,28.File transfer is not enabled,3.256;",
    );
  });

  it("sends a joiner a snapshot once the session is ready", () => {
    const { core, host, to } = setup();
    host().ready();
    core.handle({ t: "join", user: "late", owner: false, readOnly: true });
    expect(to("late")).toContain("4.size,1.0,");
  });

  it("answers a snapshot request with the current screen", () => {
    const { core, host, posted } = setup();
    core.handle({ t: "snapshot" });
    expect(posted.at(-1)).toEqual({ t: "snapshot", data: "" });
    host().ready();
    core.handle({ t: "snapshot" });
    const last = posted.at(-1) as { t: string; data: string };
    expect(last.t).toBe("snapshot");
    expect(last.data).toContain("4.size,1.0,");
  });

  it("reports a client error once", () => {
    const { host, posted } = setup();
    host().fail("nope", 0x203);
    host().fail("again", 0x203);
    expect(posted.filter((m) => m.t === "error")).toHaveLength(1);
  });

  it("keeps audio declarations isolated across session joins and recording snapshots", async () => {
    let host!: RemoteHost;
    const worker = Object.assign(new EventEmitter(), {
      postMessage: (message: ToWorker) => core.handle(message),
      terminate: vi.fn(),
    });
    const core = new EngineCore(
      { post: (message) => worker.emit("message", message) },
      wasm,
      {
        rdp: (h) => {
          host = h;
          return {
            start() {},
            stop() {},
            key() {},
            mouse() {},
            resize() {},
            clipboard() {},
          };
        },
      },
    );
    const session = new EngineSession({
      config: { protocol: "rdp", settings: {} },
      worker,
      log: vi.fn(),
    });
    const socket = () =>
      Object.assign(new EventEmitter(), {
        readyState: 1,
        send: vi.fn(),
        close: vi.fn(),
      });
    const owner = socket();
    const viewer = socket();
    const audioHeaders = (peer: ReturnType<typeof socket>) =>
      peer.send.mock.calls
        .map(([data]) => data)
        .join("")
        .match(/5\.audio,/g) ?? [];
    try {
      session.attach(owner, { owner: true, readOnly: false });
      host.ready();
      host.audio(44100, 2, new Uint8Array([1, 2, 3, 4]));
      await new Promise((r) => setImmediate(r));
      session.attach(viewer, { owner: false, readOnly: true });
      expect(audioHeaders(owner)).toHaveLength(1);
      expect(audioHeaders(viewer)).toHaveLength(1);
      const snapshot = await new Promise<string>((done) =>
        session.snapshot(done),
      );
      expect(snapshot).toContain("audio/L16;rate=44100,channels=2");
      expect(audioHeaders(owner)).toHaveLength(1);
      expect(audioHeaders(viewer)).toHaveLength(1);
      viewer.emit("close");
      viewer.send.mockClear();
      const replacement = socket();
      session.attach(replacement, { owner: false, readOnly: true });
      expect(audioHeaders(replacement)).toHaveLength(1);
      host.audio(48000, 2, new Uint8Array([5, 6, 7, 8]));
      await new Promise((r) => setImmediate(r));
      expect(audioHeaders(owner)).toHaveLength(2);
      expect(audioHeaders(replacement)).toHaveLength(2);
      expect(viewer.send).not.toHaveBeenCalled();
    } finally {
      session.end();
    }
  });

  it("declares the active audio stream only to late joiners and recordings", async () => {
    const { core, host, posted, to } = setup();
    host().ready();
    host().audio(44100, 2, new Uint8Array([1, 2, 3, 4]));
    await new Promise((r) => setImmediate(r));
    posted.length = 0;
    core.handle({ t: "join", user: "listener", owner: false, readOnly: true });
    expect(to("listener")).toContain(
      "5.audio,1.1,31.audio/L16;rate=44100,channels=2;",
    );
    expect(posted.filter((m) => m.t === "out" && !m.to)).toHaveLength(0);
    core.handle({ t: "snapshot" });
    expect(posted.at(-1)).toMatchObject({
      t: "snapshot",
      data: expect.stringContaining("5.audio,1.1,"),
    });
    core.handle({ t: "leave", user: "listener" });
    host().audio(48000, 2, new Uint8Array([5, 6, 7, 8]));
    await new Promise((r) => setImmediate(r));
    posted.length = 0;
    core.handle({
      t: "join",
      user: "replacement",
      owner: false,
      readOnly: true,
    });
    expect(to("replacement")).toContain("audio/L16;rate=48000,channels=2");
    expect(to("replacement")).not.toContain("rate=44100");
    expect(to("listener")).toBe("");
  });

  it("streams audio as L16 and switches streams when the format changes", async () => {
    const { host, posted } = setup();
    host().audio(44100, 2, new Uint8Array([1, 2, 3, 4]));
    host().audio(44100, 2, new Uint8Array([5, 6]));
    host().audio(22050, 1, new Uint8Array([7, 8]));
    await new Promise((r) => setImmediate(r));
    const text = posted.map((m) => (m.t === "out" ? m.data : "")).join("");
    expect(text.match(/5\.audio,/g)).toHaveLength(2);
    expect(text).toContain("audio/L16;rate=44100,channels=2");
    expect(text).toContain("audio/L16;rate=22050,channels=1");
  });
});

describe("DriveFolder", () => {
  it("keeps every path inside the folder", () => {
    const dir = tmp();
    const drive = new DriveFolder(dir);
    expect(drive.resolve("/a/b.txt")).toBe(path.join(drive.root, "a", "b.txt"));
    expect(drive.resolve("\\a\\b.txt")).toBe(
      path.join(drive.root, "a", "b.txt"),
    );
    expect(drive.resolve("/../x")).toBeNull();
    expect(drive.resolve("/a/../../x")).toBeNull();
    expect(drive.resolve("/a\0b")).toBeNull();
  });

  it("refuses a symlink that leads out", () => {
    const dir = tmp();
    const outside = tmp();
    try {
      fs.symlinkSync(outside, path.join(dir, "link"), "junction");
    } catch {
      return;
    }
    const drive = new DriveFolder(dir);
    expect(drive.resolve("/link/file")).toBeNull();
  });

  it("lists a folder as Guacamole's stream index", () => {
    const dir = tmp();
    fs.mkdirSync(path.join(dir, "sub"));
    fs.writeFileSync(path.join(dir, "f"), "");
    const listing = JSON.parse(new DriveFolder(dir).listing("/")!);
    expect(listing).toEqual({
      "/sub": STREAM_INDEX_MIMETYPE,
      "/f": "application/octet-stream",
    });
  });
});

describe("the microphone", () => {
  const FORMAT = { rate: 44100, channels: 2 };
  const L16 = "audio/L16;rate=44100,channels=2";
  const PCM = Buffer.from([1, 0, 2, 0]);
  const says = (...args: (string | number)[]) =>
    ["termix-microphone", ...args.map(String)]
      .map((part) => `${part.length}.${part}`)
      .join(",") + ";";

  function listening() {
    const made = setup();
    made.host().microphone(FORMAT);
    const speak = (user = "owner", index = "5") => {
      input(made.core, user, "audio", index, L16);
      input(made.core, user, "blob", index, PCM.toString("base64"));
    };
    return { ...made, speak };
  }

  it("goes from the owner's page to the remote side", () => {
    const { client, to, speak } = listening();
    expect(to("owner")).toContain(says(44100, 2));
    speak();
    expect(client.microphone).toHaveBeenCalledExactlyOnceWith(PCM);
    // One answer for the stream, one for the sound.
    expect(to("owner").match(/3\.ack,1\.5,2\.OK,1\.0;/g)).toHaveLength(2);
  });

  it("takes nothing before the remote side asks, or in another format", () => {
    const made = setup();
    input(made.core, "owner", "audio", "5", L16);
    made.host().microphone({ rate: 8000, channels: 1 });
    input(made.core, "owner", "audio", "5", L16);
    input(made.core, "owner", "blob", "5", PCM.toString("base64"));
    expect(made.client.microphone).not.toHaveBeenCalled();
    expect(made.to("owner")).toContain("Not allowed");
  });

  it("stops when someone joins, and waits for the owner after", () => {
    const { core, client, to, speak } = listening();
    speak();
    core.handle({ t: "join", user: "viewer", owner: false, readOnly: false });
    expect(to("owner")).toContain(says(0, 0, "shared"));
    expect(to("viewer")).not.toContain("termix-microphone");
    input(core, "owner", "blob", "5", PCM.toString("base64"));
    speak();
    expect(client.microphone).toHaveBeenCalledOnce();
    core.handle({ t: "leave", user: "viewer" });
    expect(to("owner").endsWith(says(44100, 2))).toBe(true);
    input(core, "owner", "blob", "5", PCM.toString("base64"));
    expect(client.microphone).toHaveBeenCalledOnce();
    speak();
    expect(client.microphone).toHaveBeenCalledTimes(2);
  });

  it("is never someone else's", () => {
    const { core, client, speak } = listening();
    core.handle({ t: "join", user: "viewer", owner: false, readOnly: false });
    speak("viewer", "6");
    core.handle({ t: "leave", user: "owner" });
    speak("viewer", "7");
    expect(client.microphone).not.toHaveBeenCalled();
  });

  it("drops a piece that is too large, and ends with the remote side", () => {
    const { core, client, host, to, speak } = listening();
    speak();
    input(core, "owner", "blob", "5", "A".repeat(40_000));
    expect(client.microphone).toHaveBeenCalledOnce();
    host().microphone(null);
    expect(to("owner").endsWith(says(0, 0, ""))).toBe(true);
    input(core, "owner", "blob", "5", PCM.toString("base64"));
    expect(client.microphone).toHaveBeenCalledOnce();
  });

  it("ends when the page ends it", () => {
    const { core, client, speak } = listening();
    speak();
    input(core, "owner", "end", "5");
    input(core, "owner", "blob", "5", PCM.toString("base64"));
    expect(client.microphone).toHaveBeenCalledOnce();
  });
});
