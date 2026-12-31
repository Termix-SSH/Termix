import { Terminal } from "@xterm/xterm";
import { describe, expect, it, vi } from "vitest";
import {
  MultiLineWebLinksAddon,
  computeTerminalLinks,
} from "../../../../features/ssh-terminal/terminal/terminal-links";

interface FakeRow {
  text: string;
  wrapped?: boolean;
}

function fakeTerminal(rows: FakeRow[], cols = 80): Terminal {
  const paddedLines = rows.map((row) => {
    const chars = Array.from(row.text);
    return {
      isWrapped: !!row.wrapped,
      length: Math.max(cols, chars.length),
      getCell: (col: number) => {
        const ch = chars[col] ?? "";
        return {
          getChars: () => ch,
          getWidth: () => 1,
        };
      },
    };
  });

  return {
    cols,
    rows: rows.length,
    buffer: {
      active: {
        getNullCell: () => ({ getChars: () => "", getWidth: () => 1 }),
        getLine: (index: number) => paddedLines[index],
      },
    },
  } as unknown as Terminal;
}

const write = (terminal: Terminal, data: string) =>
  new Promise<void>((resolve) => terminal.write(data, resolve));

describe("computeTerminalLinks", () => {
  const noop = vi.fn();

  it("matches standard single-line URLs and strips trailing punctuation", () => {
    const terminal = fakeTerminal([
      {
        text: "See (https://example.com/docs?a=1&b=2). Also https://other.test/ok!",
      },
    ]);

    const links = computeTerminalLinks(terminal, 1, noop);

    expect(links.map((l) => l.text)).toEqual([
      "https://example.com/docs?a=1&b=2",
      "https://other.test/ok",
    ]);
    expect(links[0].range).toEqual({
      start: { x: 6, y: 1 },
      end: { x: 37, y: 1 },
    });
  });

  it("joins native soft-wrapped URLs across lines from any hovered row", () => {
    const part1 =
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=1234567890123456789012345";
    const part2 = "67890&redirect_uri=http://localhost:8080/callback";
    const terminal = fakeTerminal(
      [
        { text: part1, wrapped: false },
        { text: part2, wrapped: true },
      ],
      part1.length,
    );

    const fromLine1 = computeTerminalLinks(terminal, 1, noop);
    const fromLine2 = computeTerminalLinks(terminal, 2, noop);

    expect(fromLine1).toHaveLength(1);
    expect(fromLine1[0].text).toBe(part1 + part2);
    expect(fromLine1[0].range).toEqual({
      start: { x: 1, y: 1 },
      end: { x: part2.length, y: 2 },
    });
    expect(fromLine2).toHaveLength(1);
    expect(fromLine2[0].text).toBe(part1 + part2);
    expect(fromLine2[0].range).toEqual(fromLine1[0].range);
  });

  it("joins hard-wrapped tmux URLs (isWrapped=false) reaching the right edge", () => {
    const part1 =
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=1234567890123456789012345";
    const part2 = "67890&scope=openid";
    const terminal = fakeTerminal(
      [
        { text: part1, wrapped: false },
        { text: `${part2} (open in browser)`, wrapped: false },
      ],
      part1.length,
    );

    const fromLine1 = computeTerminalLinks(terminal, 1, noop);
    const fromLine2 = computeTerminalLinks(terminal, 2, noop);

    expect(fromLine1).toHaveLength(1);
    expect(fromLine1[0].text).toBe(part1 + part2);
    expect(fromLine1[0].range).toEqual({
      start: { x: 1, y: 1 },
      end: { x: part2.length, y: 2 },
    });
    expect(fromLine2).toHaveLength(1);
    expect(fromLine2[0].text).toBe(part1 + part2);
  });

  it("joins TUI-indented multi-line Google verification URLs with embedded https://", () => {
    const seg1 = "https://accounts.google.com/v3/signin/continue?plt=";
    const seg2 =
      "AKgnsbs8dFnEP4mPfgyBkOpfG8gTMZbbahfIakPIwMA2nArXbVNhB4NJ9rixqiamzzufFu0e4Ko1CIQ5ioZaegdGpECVZ1qQZnHAf_v8zC5tjdDqz3zh4aG_R-g_VFxb2w5WkfgTP5bZ&continue=https://";
    const seg3 =
      "developers.google.com/gemini-code-assist/auth/auth_success_gemini&sarp=1&scc=1&flowName=GlifWebSignIn&authuser";
    const full = seg1 + seg2 + seg3;

    const terminal = fakeTerminal(
      [
        {
          text: "     Please verify your account in your browser to continue:",
        },
        { text: `     ${seg1}` },
        { text: `     ${seg2}` },
        { text: `     ${seg3}` },
        { text: "" },
      ],
      180,
    );

    for (const line of [2, 3, 4]) {
      const links = computeTerminalLinks(terminal, line, noop);
      expect(links).toHaveLength(1);
      expect(links[0].text).toBe(full);
      expect(links[0].range).toEqual({
        start: { x: 6, y: 2 },
        end: { x: 5 + seg3.length, y: 4 },
      });
    }
  });

  it("joins TUI-indented OAuth URLs that wrap right after a dot or dash", () => {
    const seg1 =
      "https://claude.ai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-";
    const seg2 =
      "88ed-5944d1962f5e&response_type=code&redirect_uri=https%3A%2F%2Fconsole.";
    const seg3 =
      "anthropic.com%2Foauth%2Fcode%2Fcallback&scope=org%3Acreate_api_key";

    const terminal = fakeTerminal(
      [{ text: `  ${seg1}` }, { text: `  ${seg2}` }, { text: `  ${seg3}` }],
      140,
    );

    const links = computeTerminalLinks(terminal, 2, noop);
    expect(links).toHaveLength(1);
    expect(links[0].text).toBe(seg1 + seg2 + seg3);
    expect(links[0].range).toEqual({
      start: { x: 3, y: 1 },
      end: { x: 2 + seg3.length, y: 3 },
    });
  });

  it("joins inline paragraph-wrapped URLs continuing at the paragraph indent", () => {
    const prefix = "  Open ";
    const part1 =
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=123456789012345678";
    const part2 = "90&redirect_uri=http://localhost:8080/cb";

    const terminal = fakeTerminal(
      [{ text: prefix + part1 }, { text: `  ${part2}` }],
      prefix.length + part1.length,
    );

    const links = computeTerminalLinks(terminal, 1, noop);
    expect(links).toHaveLength(1);
    expect(links[0].text).toBe(part1 + part2);
    expect(links[0].range).toEqual({
      start: { x: prefix.length + 1, y: 1 },
      end: { x: 2 + part2.length, y: 2 },
    });
  });

  it("stays inside tmux vertical split panes without crossing │ borders", () => {
    const left1 = "https://example.com/very/long/path/filling/left/pane1234";
    const left2 = "5678/done";
    const right1 = "https://other.example/right/side/url/filling/right/paneA";
    const right2 = "BC/end";
    const padLeft2 = left2.padEnd(left1.length, " ");

    const terminal = fakeTerminal(
      [{ text: `${left1}│${right1}` }, { text: `${padLeft2}│${right2}` }],
      left1.length + 1 + right1.length,
    );

    const line1Links = computeTerminalLinks(terminal, 1, noop);
    const line2Links = computeTerminalLinks(terminal, 2, noop);

    expect(line1Links.map((l) => l.text)).toEqual([
      left1 + left2,
      right1 + right2,
    ]);
    expect(line2Links.map((l) => l.text)).toEqual([
      left1 + left2,
      right1 + right2,
    ]);
    // Ranges stay within each pane on the hovered row so xterm.js never drops
    // the right-pane link for intersecting the left-pane link's range.
    expect(line2Links[0].range).toEqual({
      start: { x: 1, y: 2 },
      end: { x: left2.length, y: 2 },
    });
    expect(line2Links[1].range).toEqual({
      start: { x: left1.length + 2, y: 2 },
      end: { x: left1.length + 1 + right2.length, y: 2 },
    });
  });

  it("handles a wrapped URL in the right split pane when the left pane has a separate URL", () => {
    const left1 = "https://left.example/one".padEnd(30, " ");
    const left2 = "https://left.example/two".padEnd(30, " ");
    const right1 = "https://right.example/very/long/oauth/url?token=1234567890";
    const right2 = "abcdef&state=xyz";

    const terminal = fakeTerminal(
      [{ text: `${left1}│${right1}` }, { text: `${left2}│${right2}` }],
      30 + 1 + right1.length,
    );

    const line2Links = computeTerminalLinks(terminal, 2, noop);
    expect(line2Links.map((l) => l.text)).toEqual([
      right1 + right2,
      "https://left.example/two",
    ]);
  });

  it("joins wrapped URLs inside boxed TUI frames with right padding", () => {
    const seg1 = "https://example.com/oauth?client_id=abc12345678901234567890";
    const seg2 = "&redirect_uri=https://example.com/callback";
    const innerWidth = seg1.length + 4;

    const terminal = fakeTerminal(
      [
        { text: `│  ${seg1}  │` },
        { text: `│  ${seg2.padEnd(innerWidth - 2, " ")}│` },
      ],
      100,
    );

    const links = computeTerminalLinks(terminal, 1, noop);
    expect(links).toHaveLength(1);
    expect(links[0].text).toBe(seg1 + seg2);
    expect(links[0].range).toEqual({
      start: { x: 4, y: 1 },
      end: { x: 3 + seg1.length, y: 1 },
    });

    const row2Links = computeTerminalLinks(terminal, 2, noop);
    expect(row2Links).toHaveLength(1);
    expect(row2Links[0].text).toBe(seg1 + seg2);
    expect(row2Links[0].range).toEqual({
      start: { x: 4, y: 2 },
      end: { x: 3 + seg2.length, y: 2 },
    });
  });

  it("does not merge two separate URLs on consecutive lines", () => {
    const terminal = fakeTerminal([
      { text: "https://example.com/first" },
      { text: "https://example.com/second" },
    ]);

    expect(computeTerminalLinks(terminal, 1, noop).map((l) => l.text)).toEqual([
      "https://example.com/first",
    ]);
    expect(computeTerminalLinks(terminal, 2, noop).map((l) => l.text)).toEqual([
      "https://example.com/second",
    ]);
  });

  it("does not merge prose or standalone words below a short URL", () => {
    const terminal = fakeTerminal([
      { text: "     https://example.com/docs/" },
      { text: "     Please check the documentation for details." },
      { text: "" },
      { text: "https://example.com/release" },
      { text: "Done." },
      { text: "" },
      { text: "https://example.com/" },
      { text: "Thanks" },
    ]);

    expect(computeTerminalLinks(terminal, 1, noop).map((l) => l.text)).toEqual([
      "https://example.com/docs/",
    ]);
    expect(computeTerminalLinks(terminal, 4, noop).map((l) => l.text)).toEqual([
      "https://example.com/release",
    ]);
    expect(computeTerminalLinks(terminal, 7, noop).map((l) => l.text)).toEqual([
      "https://example.com/",
    ]);
  });

  it("does not glue a standalone word onto a long URL ending in a slash", () => {
    const longUrl =
      "https://github.com/Termix-SSH/Plugin-SSH-Terminal/pull/159/files/path/";
    const terminal = fakeTerminal(
      [
        { text: longUrl },
        { text: "Done." },
        { text: "" },
        { text: longUrl },
        { text: "ok" },
      ],
      100,
    );

    expect(computeTerminalLinks(terminal, 1, noop).map((l) => l.text)).toEqual([
      longUrl,
    ]);
    expect(computeTerminalLinks(terminal, 4, noop).map((l) => l.text)).toEqual([
      longUrl,
    ]);
  });

  it("maps exact 1-based cell columns when wide CJK characters precede a URL", async () => {
    const terminal = new Terminal({
      cols: 80,
      rows: 5,
      allowProposedApi: true,
    });
    // Each CJK char occupies 2 columns: 3 chars = 6 cols, plus 1 space = col 7 (1-based: 8).
    await write(terminal, "日本語 https://example.com/ok");

    const links = computeTerminalLinks(terminal, 1, noop);
    expect(links).toHaveLength(1);
    expect(links[0].text).toBe("https://example.com/ok");
    expect(links[0].range).toEqual({
      start: { x: 8, y: 1 },
      end: { x: 29, y: 1 },
    });

    terminal.dispose();
  });

  it("strips closing delimiters from the end of a wrapped URL", () => {
    const prefix = "(";
    const part1 =
      "https://example.com/a/very/long/path/that/hits/the/right/edge/of/terminal123456";
    const part2 = "78/end) next word";

    const terminal = fakeTerminal(
      [{ text: prefix + part1 }, { text: part2 }],
      prefix.length + part1.length,
    );

    const links = computeTerminalLinks(terminal, 1, noop);
    expect(links).toHaveLength(1);
    expect(links[0].text).toBe(`${part1}78/end`);
  });

  it("works with a real xterm Terminal buffer using cursor-positioned tmux redraws", async () => {
    const terminal = new Terminal({
      cols: 80,
      rows: 10,
      allowProposedApi: true,
    });
    const handler = vi.fn();
    const addon = new MultiLineWebLinksAddon(handler);
    terminal.loadAddon(addon);

    const part1 =
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=1234567890123456789012345";
    const part2 = "67890&redirect_uri=http://localhost:8080/callback";

    // Simulate tmux drawing each row with absolute cursor positioning (isWrapped=false).
    await write(terminal, `\x1b[1;1H${part1}\x1b[2;1H${part2}`);

    expect(terminal.buffer.active.getLine(1)?.isWrapped).toBe(false);

    const links = computeTerminalLinks(terminal, 2, handler);
    expect(links).toHaveLength(1);
    expect(links[0].text).toBe(part1 + part2);
    expect(links[0].range).toEqual({
      start: { x: 1, y: 1 },
      end: { x: part2.length, y: 2 },
    });

    addon.dispose();
    terminal.dispose();
  });
});
