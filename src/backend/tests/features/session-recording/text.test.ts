import { describe, expect, it } from "vitest";
import {
  castToText,
  searchCast,
} from "../../../features/session-recording/text.js";

type Event = [number, string, string];

async function text(events: Event[], startedAt: string | null = null) {
  const cast = [{ version: 2, width: 80, height: 24 }, ...events]
    .map((line) => JSON.stringify(line))
    .join("\n");
  return fromBytes(Buffer.from(cast), startedAt);
}

async function fromBytes(bytes: Buffer, startedAt: string | null, step = 7) {
  async function* chunks() {
    for (let i = 0; i < bytes.length; i += step) {
      yield bytes.subarray(i, i + step);
    }
  }
  let out = "";
  for await (const part of castToText(chunks(), startedAt)) out += part;
  return out;
}

const shown = (data: string) => text([[0, "o", data]]);

describe("a terminal recording as text", () => {
  it("has the lines without colors and titles", async () => {
    expect(
      await shown("\x1b]0;title\x07\x1b[1;32muser\x1b[0m$ ls é\r\nfile\r\n"),
    ).toBe("user$ ls é\nfile\n");
    expect(await shown("a\x1b]8;;http://x\x1b\\b\x1b(Bc")).toBe("abc\n");
  });

  it("never holds typed keys", async () => {
    expect(
      await text([
        [0, "o", "Password: "],
        [1, "i", "secret\r"],
        [2, "o", "\r\n$ "],
      ]),
    ).toBe("Password:\n$\n");
  });

  it("shows a line the way it ended up", async () => {
    expect(await shown("10%\r50%\r100%\n")).toBe("100%\n");
    expect(await shown("abcd\b\b\x1b[K12\n")).toBe("ab12\n");
    expect(await shown("abc\x1b[2Dx\n")).toBe("axc\n");
    expect(await shown("abcd\x1b[2G\x1b[P\n")).toBe("acd\n");
    expect(await shown("ad\b\x1b[2@bc\n")).toBe("abcd\n");
    expect(await shown("abc\x1b[2D\x1b[Xz\n")).toBe("azc\n");
    expect(await shown("abc\x1b[2K\x1b[1Gx\n")).toBe("x\n");
    expect(await shown("abc\b\x1b[1Kx\n")).toBe("  x\n");
    expect(await shown("a\tb\x1b[3Cc\n")).toBe("a       b   c\n");
  });

  it("leaves full screen programs out", async () => {
    expect(
      await shown("$ vim\r\n\x1b[?1049hjunk\r\n\x1b[2J\x1b[?1049l$ done\r\n"),
    ).toBe("$ vim\n$ done\n");
  });

  it("keeps what stood on a line that was cleared", async () => {
    expect(await shown("$ clear\x1b[H\x1b[2J$ next")).toBe("$ clear\n$ next\n");
  });

  it("drops characters that hide or reorder text", async () => {
    expect(await shown("a\u202eb\x00\u2066c\n")).toBe("abc\n");
  });

  it("starts lines with their time when asked", async () => {
    expect(
      await text(
        [
          [1, "o", "one\r\n"],
          [2.5, "o", "tw"],
          [3, "o", "o\r\n\r\n"],
        ],
        "2026-12-22T10:00:00.000Z",
      ),
    ).toBe(
      "[2026-12-22T10:00:01.000Z] one\n" +
        "[2026-12-22T10:00:02.500Z] two\n" +
        "[2026-12-22T10:00:03.000Z]\n",
    );
    expect(await text([[1, "o", "a\n"]], "not a time")).toBe("[+1.000s] a\n");
  });

  it("skips damaged lines and a cut off end", async () => {
    const cast =
      '{"version":2}\n[0,"o","a\\n"]\n[1,"o"\n[null,"o","x"]\n[2,"o","b\\n"]\n[3,"o","c';
    expect(await fromBytes(Buffer.from(cast), null)).toBe("a\nb\n");
  });

  it("handles a huge line and a lot of output", async () => {
    const wide = await shown(`\x1b[99999Cx${"y".repeat(20_000)}\n`);
    expect(wide.length).toBeLessThanOrEqual(10_001);
    const events = Array.from({ length: 3000 }, (_, i): Event => [
      i,
      "o",
      `${"line".repeat(20)}\r\n`,
    ]);
    const out = await fromBytes(
      Buffer.from(events.map((e) => JSON.stringify(e)).join("\n")),
      null,
      4096,
    );
    expect(out.split("\n")).toHaveLength(3001);
  });
});

describe("finding text", () => {
  const find = (events: Event[], query: string, limit = 10) => {
    async function* chunks() {
      for (const event of events)
        yield Buffer.from(`${JSON.stringify(event)}\n`);
    }
    return searchCast(chunks(), query, limit);
  };

  it("jumps to where the line was finished", async () => {
    expect(
      await find(
        [
          [1, "o", "$ apt "],
          [3, "o", "Install\r\n"],
          [4, "i", "install"],
          [9, "o", "Installed"],
        ],
        "install",
      ),
    ).toEqual({
      matches: [
        { at: 3, line: "$ apt Install" },
        { at: 9, line: "Installed" },
      ],
      more: false,
    });
  });

  it("stops at the limit and says that there is more", async () => {
    const events = Array.from({ length: 9 }, (_, i): Event => [
      i,
      "o",
      "yes\r\n",
    ]);
    const { matches, more } = await find(events, "yes", 3);
    expect(matches.map((match) => match.at)).toEqual([0, 1, 2]);
    expect(more).toBe(true);
  });

  it("shows the part of a very long line that matches", async () => {
    const { matches } = await find(
      [[0, "o", `${"a".repeat(2000)}needle${"b".repeat(2000)}`]],
      "needle",
    );
    expect(matches[0].line).toContain("needle");
    expect(matches[0].line.length).toBeLessThanOrEqual(300);
  });
});
