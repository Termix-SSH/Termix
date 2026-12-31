import { beforeAll, describe, expect, it, vi } from "vitest";
import { wasmBytes } from "./engine/wasm-bytes.js";
import {
  loadWasm,
  type Wasm,
} from "../../../features/remote-desktop/engine/worker/wasm.js";
import { TerminalView } from "../../../features/remote-desktop/engine/worker/telnet/terminal.js";
import { RustDeskClient } from "../../../features/remote-desktop/engine/worker/rustdesk/client.js";
import { Display } from "../../../features/remote-desktop/engine/worker/display.js";
import { Output } from "../../../features/remote-desktop/engine/worker/output.js";
import { type RemoteHost } from "../../../features/remote-desktop/engine/worker/remote.js";
import { Settings } from "../../../features/remote-desktop/engine/worker/settings.js";

let wasm: Wasm;
beforeAll(() => {
  wasm = loadWasm(new WebAssembly.Module(wasmBytes as BufferSource));
});

function fakeHost() {
  const out = new Output({ post: () => {} });
  const display = new Display(out, { rgbaPng: () => new Uint8Array(0) });
  const fail = vi.fn();
  const ready = vi.fn();
  const host: RemoteHost = {
    out,
    display,
    wasm,
    settings: new Settings({}),
    drive: null,
    log: () => {},
    ready,
    fail,
    closed: () => {},
    clipboard: () => {},
    sendFile: () => {},
    audio: () => {},
  };
  return { host, display, fail, ready };
}

const write = (view: TerminalView, data: string) =>
  new Promise<void>((resolve) => view.term.write(data, resolve));

describe("counts and sizes picked by a remote server", () => {
  it("repeats a character no more than a screenful", async () => {
    const view = new TerminalView(fakeHost().host, 640, 384);
    await write(view, "a\x1b[5000000b");
    expect(view.term.buffer.active.baseY).toBeLessThanOrEqual(view.term.rows);
    view.dispose();
  });

  it("does not repeat a cell piled high with marks", async () => {
    const view = new TerminalView(fakeHost().host, 640, 384);
    await write(view, `a${"\u0301".repeat(20000)}\x1b[500b`);
    const line = view.term.buffer.active.getLine(0)!;
    expect(line.getCell(1)!.getChars()).toBe("");
    view.dispose();
  });

  it("scrolls, inserts and tabs without looping on the count", async () => {
    const view = new TerminalView(fakeHost().host, 640, 384);
    const started = performance.now();
    for (const final of ["S", "T", "L", "M", "I", "Z", " @", " A", "'}"]) {
      await write(view, `\x1b[3000000${final}`);
    }
    expect(performance.now() - started).toBeLessThan(2000);
    view.dispose();
  });

  it("ends a RustDesk session with a screen too large to hold", () => {
    const { host, display, fail, ready } = fakeHost();
    const client = new RustDeskClient(host) as unknown as {
      useDisplay(w: number, h: number, info: object): boolean;
    };
    client.useDisplay(100_000, 100_000, { cursorEmbedded: false });
    expect(display.size).toEqual({ width: 0, height: 0 });
    expect(fail).toHaveBeenCalledWith(
      "The remote screen is too large",
      expect.any(Number),
    );
    expect(ready).not.toHaveBeenCalled();
  });
});
