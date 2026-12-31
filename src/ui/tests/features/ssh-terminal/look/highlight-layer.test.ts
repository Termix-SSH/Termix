import { Terminal, type IDecorationOptions } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HighlightLayer } from "../../../../features/ssh-terminal/look/highlight-layer";
import type { HighlightRule } from "../../../../../types/ssh-terminal/terminal-settings";

let terminal: Terminal;
let layer: HighlightLayer;
let drawn: Array<IDecorationOptions & { disposed: boolean; line: number }>;

const write = (data: string) =>
  new Promise<void>((resolve) => terminal.write(data, resolve));
const frame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const live = () => drawn.filter((item) => !item.disposed);

const error: HighlightRule = {
  id: "1",
  pattern: "error",
  regex: false,
  matchCase: false,
  color: "red",
};

beforeEach(() => {
  terminal = new Terminal({
    cols: 10,
    rows: 5,
    allowProposedApi: true,
    theme: { red: "#ff0000", green: "#00ff00" },
  });
  drawn = [];
  const register = terminal.registerDecoration.bind(terminal);
  vi.spyOn(terminal, "registerDecoration").mockImplementation((options) => {
    const item = { ...options, disposed: false, line: options.marker.line };
    drawn.push(item);
    const decoration = register(options);
    decoration?.onDispose(() => (item.disposed = true));
    return decoration;
  });
  layer = new HighlightLayer(terminal);
});

afterEach(() => {
  layer.dispose();
  terminal.dispose();
});

describe("HighlightLayer", () => {
  it("colors matches without touching the text", async () => {
    await write("an error\r\nfine");
    terminal.selectAll();
    const before = terminal.getSelection();
    layer.set([error]);
    await frame();
    expect(live()).toMatchObject([
      { line: 0, x: 3, width: 5, foregroundColor: "#ff0000" },
    ]);
    terminal.selectAll();
    expect(terminal.getSelection()).toBe(before);
  });

  it("follows a match over a wrapped line and past wide characters", async () => {
    await write("1234567 error\r\n日本error");
    layer.set([error]);
    await frame();
    expect(live().map(({ line, x, width }) => [line, x, width])).toEqual([
      [0, 8, 2],
      [1, 0, 3],
      [2, 4, 5],
    ]);
  });

  it("keeps what it drew while the line stays, and redraws when it changes", async () => {
    await write("error");
    layer.set([error]);
    await frame();
    terminal.resize(10, 6);
    await frame();
    expect(drawn).toHaveLength(1);
    await write("\r\x1b[Kok error");
    terminal.resize(10, 5);
    await frame();
    expect(live()).toMatchObject([{ x: 3, width: 5 }]);
    await write("\r\x1b[Knothing");
    terminal.resize(10, 6);
    await frame();
    expect(live()).toEqual([]);
  });

  it("drops its marks on the other screen and draws there too", async () => {
    await write("error");
    layer.set([error]);
    await frame();
    await write("\x1b[?1049h\x1b[Hxx error");
    await frame();
    expect(live()).toMatchObject([{ x: 3 }]);
    await write("\x1b[?1049l");
    await frame();
    expect(live()).toMatchObject([{ x: 0 }]);
  });

  it("uses the theme's color and follows a theme change", async () => {
    await write("error");
    layer.set([{ ...error, color: "green" }]);
    await frame();
    terminal.options.theme = { green: "#008800" };
    layer.refresh();
    await frame();
    expect(live()).toMatchObject([{ foregroundColor: "#008800" }]);
  });

  it("runs regex rules once the matcher has loaded", async () => {
    await write("code 500");
    layer.set([{ ...error, pattern: "5\\d\\d", regex: true }]);
    await vi.waitFor(async () => {
      await frame();
      expect(live()).toMatchObject([{ x: 5, width: 3 }]);
    });
  });

  it("removes everything when the rules go", async () => {
    await write("error");
    layer.set([error]);
    await frame();
    layer.set([]);
    await frame();
    expect(live()).toEqual([]);
  });
});
