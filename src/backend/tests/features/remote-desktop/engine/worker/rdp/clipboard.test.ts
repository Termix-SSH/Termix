import { afterEach, describe, expect, it, vi } from "vitest";
import { RdpClipboard } from "../../../../../../features/remote-desktop/engine/worker/rdp/clipboard.js";
import type { LocalOffer } from "../../../../../../features/remote-desktop/engine/worker/clipboard-transfers.js";
import { RdpClient } from "../../../../../../features/remote-desktop/engine/worker/rdp/client.js";
import { Settings } from "../../../../../../features/remote-desktop/engine/worker/settings.js";

afterEach(() => vi.useRealTimers());

const settle = () => new Promise((resolve) => setImmediate(resolve));
const offer = (id: string, size = 10): LocalOffer => ({
  id,
  files: [
    { index: 0, path: "a.txt", size, modified: 5, directory: false },
    { index: 3, path: "b.txt", size: null, modified: 0, directory: false },
  ],
});

function setup() {
  const rdp = {
    clipboard_wants: vi.fn(),
    clipboard_set: vi.fn(),
    clipboard_set_picture: vi.fn(),
    clipboard_set_files: vi.fn(() => true),
    clipboard_read: vi.fn(),
    clipboard_answer: vi.fn(),
  };
  const transfers = {
    remotePicture: vi.fn(),
    remoteFiles: vi.fn(),
    remoteGone: vi.fn(),
    readLocal: vi.fn(async (): Promise<Buffer | null> => Buffer.from("data")),
  };
  const state = { up: true };
  const holdKeys = vi.fn();
  const clip = new RdpClipboard(
    () => (state.up ? (rdp as never) : null),
    vi.fn(),
    holdKeys,
    { transfers: transfers as never },
  );
  const request = (over: object = {}) => ({
    k: "clipRequest" as const,
    id: 9,
    index: 0,
    size: false,
    offset: 2,
    length: 4,
    ...over,
  });
  return { clip, rdp, transfers, holdKeys, state, request };
}

describe("the RDP clipboard", () => {
  it("offers again what was copied last after a reconnect", () => {
    const { clip, rdp, state, holdKeys } = setup();
    clip.wants(true, false);
    clip.setText("text");
    clip.setPicture(Buffer.from("png"));
    expect(clip.setFiles(offer("a"))).toBe(true);
    expect(holdKeys).toHaveBeenCalledTimes(3);
    expect(
      JSON.parse(rdp.clipboard_set_files.mock.calls[0]![0 as never]),
    ).toEqual([
      { path: "a.txt", size: 10, modified: 5, directory: false },
      { path: "b.txt", size: 0, modified: 0, directory: false },
    ]);
    state.up = false;
    clip.reset();
    expect(clip.setFiles(offer("b"))).toBe(false);
    state.up = true;
    clip.connected();
    expect(rdp.clipboard_wants).toHaveBeenLastCalledWith(true, false);
    expect(rdp.clipboard_set_files).toHaveBeenCalledTimes(2);
  });

  it("passes on what the server copied", () => {
    const { clip, transfers } = setup();
    clip.handle({ k: "clipPicture", png: new Uint8Array([1]) });
    clip.handle({ k: "clipFiles", files: [1], lock: 4 });
    clip.handle({ k: "clipGone" });
    expect(transfers.remotePicture).toHaveBeenCalledWith(Buffer.from([1]));
    expect(transfers.remoteFiles).toHaveBeenCalledWith([1], 4);
    expect(transfers.remoteGone).toHaveBeenCalled();
  });

  it("matches answers to reads, and gives up after a while", async () => {
    const { clip, rdp, state } = setup();
    const first = clip.read(0, 0, 5, 1);
    const second = clip.read(1, 5, 5, undefined);
    const ids = rdp.clipboard_read.mock.calls.map((c) => c[0] as number);
    clip.handle({ k: "clipData", id: ids[1], data: new Uint8Array([2]) });
    clip.handle({ k: "clipData", id: ids[0] });
    expect(await first).toBeNull();
    expect(await second).toEqual(Buffer.from([2]));
    const gone = clip.read(0, 0, 5, 1);
    clip.reset();
    expect(await gone).toBeNull();
    vi.useFakeTimers();
    const slow = clip.read(0, 0, 5, 1);
    vi.advanceTimersByTime(30_000);
    expect(await slow).toBeNull();
    state.up = false;
    expect(await clip.read(0, 0, 5, 1)).toBeNull();
  });

  it("reads offered files for the server, a locked copy too", async () => {
    const { clip, rdp, transfers, request } = setup();
    clip.setFiles(offer("old"));
    clip.handle({ k: "clipLock", id: 1 });
    clip.setFiles(offer("new"));
    clip.handle(request({ lock: 1 }));
    clip.handle(request({ id: 10 }));
    await settle();
    const ids = (transfers.readLocal.mock.calls as unknown[][]).map(
      (c) => (c[0] as LocalOffer).id,
    );
    expect(ids).toEqual(["old", "new"]);
    expect(rdp.clipboard_answer.mock.calls).toEqual([
      [9, Buffer.from("data")],
      [10, Buffer.from("data")],
    ]);
    clip.handle({ k: "clipUnlock", id: 1 });
    clip.handle(request({ size: true }));
    const size = Buffer.alloc(8);
    size[0] = 10;
    expect(rdp.clipboard_answer).toHaveBeenLastCalledWith(9, size);
  });

  it("says no without files, and to a flood of requests", async () => {
    const { clip, rdp, transfers, request } = setup();
    clip.setText("only text");
    clip.handle({ k: "clipLock", id: 1 });
    clip.handle(request());
    expect(rdp.clipboard_answer).toHaveBeenLastCalledWith(9, undefined);
    clip.setFiles(offer("a"));
    transfers.readLocal.mockReturnValue(new Promise(() => {}));
    for (let id = 0; id < 20; id++) clip.handle(request({ id }));
    expect(transfers.readLocal).toHaveBeenCalledTimes(16);
    expect(rdp.clipboard_answer).toHaveBeenLastCalledWith(19, undefined);
  });
});

describe("several monitors", () => {
  const TWO = JSON.stringify([
    { x: 0, y: 0, width: 1920, height: 1080, scale: 100, primary: true },
    { x: 1920, y: 0, width: 1280, height: 1024, scale: 100, primary: false },
  ]);

  function client(settings: Record<string, string> = {}, live = true) {
    vi.useFakeTimers();
    const c = new RdpClient({
      settings: new Settings(settings),
      log: vi.fn(),
      transfers: null,
    } as never);
    const rdp = {
      set_monitors: vi.fn(() => live),
      resize: vi.fn(() => live),
      take_output: () => new Uint8Array(),
      take_events: () => [],
    };
    const reconnect = vi.fn();
    Object.assign(c as unknown as Record<string, unknown>, {
      rdp,
      connected: true,
      reconnect,
      pump: vi.fn(),
      size: { width: 1920, height: 1080, dpi: 96 },
    });
    return { c, rdp, reconnect };
  }

  it("asks the server once, and leaves the window size out of it", () => {
    const { c, rdp, reconnect } = client();
    expect(c.maxMonitors).toBe(4);
    c.argument("termix-monitors", TWO);
    c.argument("termix-monitors", TWO);
    c.resize(1000, 700, 0);
    vi.advanceTimersByTime(400);
    expect(rdp.set_monitors).toHaveBeenCalledTimes(1);
    expect(rdp.resize).not.toHaveBeenCalled();
    c.width = 3200;
    c.height = 1080;
    vi.advanceTimersByTime(5000);
    expect(reconnect).not.toHaveBeenCalled();
    // Back to one, at the size the window has now.
    c.argument("termix-monitors", "[]");
    vi.advanceTimersByTime(400);
    expect(rdp.resize).toHaveBeenCalledWith(1000, 700, 100);
  });

  it("connects again when the server can't change it live", () => {
    const { c, reconnect } = client({}, false);
    c.argument("termix-monitors", TWO);
    vi.advanceTimersByTime(400);
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it("connects again once when the server keeps its size", () => {
    const { c, reconnect } = client();
    c.argument("termix-monitors", TWO);
    vi.advanceTimersByTime(20_000);
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it("refuses a bad list, a look only session and a RemoteApp", () => {
    for (const [settings, value] of [
      [{}, "[1,2]"],
      [{ "read-only": "true" }, TWO],
      [{ "remote-app": "||notepad" }, TWO],
    ] as const) {
      const { c, rdp } = client(settings);
      c.argument("termix-monitors", value);
      vi.advanceTimersByTime(400);
      expect(rdp.set_monitors).not.toHaveBeenCalled();
    }
  });
});
