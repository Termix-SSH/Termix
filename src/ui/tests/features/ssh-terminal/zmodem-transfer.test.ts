import { base64ToBytes } from "@/lib/base64";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bytesToBase64,
  ZmodemController,
  type ZmodemState,
} from "../../../features/ssh-terminal/terminal/zmodem-transfer";
import {
  dataPacket,
  hexHeader,
  packPosition,
  ZEnd,
  ZFrame,
} from "../../../features/ssh-terminal/terminal/zmodem-frames";

const saveFile = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-file", () => ({ saveFile }));
beforeEach(() => saveFile.mockReset());

const latin1 = (text: string) =>
  bytesToBase64(Array.from(text, (c) => c.charCodeAt(0)));

function setUp() {
  const states: ZmodemState[] = [];
  const sent: Array<{ type: string; data?: string }> = [];
  const written: Uint8Array[] = [];
  const controller = new ZmodemController((state) => states.push(state));
  controller.attach({
    send: (message) => sent.push(message),
    write: (bytes) => written.push(bytes),
  });
  return { controller, states, sent, written };
}

describe("ZmodemController", () => {
  it("round trips base64", () => {
    const bytes = new Uint8Array([0, 1, 127, 128, 255]);
    expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(
      Array.from(bytes),
    );
  });

  it("hands back output that only looked like ZMODEM", () => {
    const { controller, sent, written } = setUp();
    controller.feed(latin1("plain text"));
    expect(new TextDecoder().decode(written[0])).toBe("plain text");
    expect(sent).toEqual([{ type: "zend" }]);
  });

  it("answers sz with ZRINIT and shows a download", () => {
    const { controller, sent, states } = setUp();
    controller.feed(latin1("**\x18B00000000000000\r\x8a\x11"));
    const zinput = sent.find((m) => m.type === "zinput");
    expect(zinput).toBeDefined();
    const reply = String.fromCharCode(...base64ToBytes(zinput!.data!));
    // ZRINIT is header type 01.
    expect(reply.startsWith("**\x18B01")).toBe(true);
    expect(sent.some((m) => m.type === "zend")).toBe(false);
    controller.dispose();
    expect(states.at(-1)).toEqual({ phase: "idle" });
  });

  it("swallows the rest of a cancelled download but keeps the prompt", () => {
    vi.useFakeTimers();
    try {
      const { controller, sent, states, written } = setUp();
      controller.feed(latin1("**\x18B00000000000000\r\x8a\x11"));
      controller.abort();
      expect(states.at(-1)).toEqual({ phase: "idle" });
      expect(sent.at(-1)?.type).toBe("zinput");
      controller.feed(latin1("file\0bytes".repeat(500)));
      vi.advanceTimersByTime(250);
      controller.feed(latin1("\x18i\0\r\n\x1b[1m$ "));
      vi.advanceTimersByTime(299);
      expect(sent.at(-1)?.type).toBe("zinput");
      vi.advanceTimersByTime(1);
      expect(sent.at(-1)).toEqual({ type: "zend" });
      expect(written.map((b) => new TextDecoder().decode(b))).toEqual([
        "\r\n\x1b[1m$ ",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops swallowing when the host never stops", () => {
    vi.useFakeTimers();
    try {
      const { controller, sent, written } = setUp();
      controller.feed(latin1("**\x18B00000000000000\r\x8a\x11"));
      controller.abort();
      for (let i = 0; i < 100; i++) {
        controller.feed(latin1("\0"));
        vi.advanceTimersByTime(100);
      }
      expect(sent.at(-1)).toEqual({ type: "zend" });
      expect(written).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves the packets returned by a completed download", async () => {
    const { controller, states, sent } = setUp();
    // Header, offer and payload from sz sending a twelve byte file.
    controller.feed("KioYQjAwMDAwMDAwMDAwMDAwDYoR");
    controller.feed(
      "KhhDBAAAAADdUaIzczI0ZmlsZQAxMiAxNTMxMDEzNTc2MyAxMDA2NDQgMCAxIDEyABhrCW95hxE=",
    );
    controller.feed("KhhDCgAAAAC875KMczI0Y29udGVudHMKGGidxvB5KhhDCwwAAAC0eST7");
    expect(saveFile).toHaveBeenCalledOnce();
    const [name, content] = saveFile.mock.calls[0] as [string, Blob];
    expect(name).toBe("s24file");
    expect(await content.text()).toBe("s24contents\n");
    expect(states.at(-1)).toEqual({
      phase: "receiving",
      name: "s24file",
      done: 12,
      total: 12,
    });

    // sz says goodbye and the shell prompt follows in the same piece.
    controller.feed(latin1("**\x18B0800000000022d\r\x8a"));
    expect(sent.at(-1)?.type).toBe("zinput");
    controller.feed(latin1("OO$ "));
    expect(sent.at(-1)).toEqual({ type: "zend" });
    expect(states.at(-1)).toEqual({ phase: "idle" });
  });

  it("asks for files when the host runs rz", async () => {
    const { controller, states, sent } = setUp();
    // ZRINIT from rz: flags say it can take full duplex and overlap.
    controller.feed(latin1("**\x18B0100000023be50\r\x8a\x11"));
    expect(states.at(-1)).toEqual({ phase: "choose" });
    const before = sent.length;
    controller.sendFiles([]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // No files: the session closes with ZFIN (header type 08).
    const replies = sent
      .slice(before)
      .filter((m) => m.type === "zinput")
      .map((m) => String.fromCharCode(...base64ToBytes(m.data!)));
    expect(replies.some((r) => r.includes("**\x18B08"))).toBe(true);
    controller.abort();
    expect(states.at(-1)).toEqual({ phase: "idle" });
  });

  it("waits for the rest of a header that came in pieces", () => {
    const { controller, sent, written } = setUp();
    controller.feed(latin1("**\x18B0000"));
    expect(sent).toEqual([]);
    controller.feed(latin1("0000000000\r\x8a\x11"));
    expect(sent.map((m) => m.type)).toEqual(["zinput"]);
    expect(written).toEqual([]);
    controller.dispose();
  });

  it("gives back a piece of a header that turned out to be text", () => {
    const { controller, sent, written } = setUp();
    controller.feed(latin1("**\x18B00"));
    controller.feed(latin1("nope"));
    expect(new TextDecoder().decode(written[0])).toBe("**\x18B00nope");
    expect(sent).toEqual([{ type: "zend" }]);
  });

  it("shows what the shell printed after the host cancelled", () => {
    const { controller, sent, written } = setUp();
    controller.feed(latin1("**\x18B00000000000000\r\x8a\x11"));
    const before = sent.length;
    controller.feed(latin1("\x18".repeat(10) + "\b".repeat(10) + "$ "));
    expect(sent.slice(before)).toEqual([{ type: "zend" }]);
    expect(new TextDecoder().decode(written.at(-1))).toBe("$ ");
  });

  it("tells the host to stop when it sends broken bytes", () => {
    const { controller, sent, states } = setUp();
    controller.feed(latin1("**\x18B00000000000000\r\x8a\x11"));
    controller.feed(latin1("**\x18B0400000000ffff\r\x8a\x11"));
    // Ten, because a busy sz swallows the first one.
    const reply = base64ToBytes(sent.at(-1)!.data!);
    expect(Array.from(reply.slice(0, 10))).toEqual(Array(10).fill(24));
    expect(states.at(-1)).toEqual({ phase: "idle" });
    controller.dispose();
  });

  it("refuses an rz that needs small pieces", () => {
    const { controller, sent, states } = setUp();
    const half = hexHeader(ZFrame.RINIT, Uint8Array.of(0, 4, 0, 0x23));
    controller.feed(bytesToBase64(half));
    expect(sent.at(-1)).toEqual({ type: "zend" });
    expect(states.at(-1)).toEqual({ phase: "idle" });
  });

  it("sends files, counts them together and says goodbye", async () => {
    const states: ZmodemState[] = [];
    const sent: Array<{ type: string; data?: string }> = [];
    const controller = new ZmodemController((state) => states.push(state));
    let waiting = 5 * 1024 * 1024;
    const waited = vi.fn(() => {
      const now = waiting;
      waiting = 0;
      return now;
    });
    const answer = (bytes: Uint8Array) => controller.feed(bytesToBase64(bytes));
    controller.attach({
      write: () => undefined,
      waiting: waited,
      send: (message) => {
        sent.push(message);
        if (!message.data) return;
        const bytes = base64ToBytes(message.data);
        const kind = String.fromCharCode(...bytes.slice(4, 6));
        queueMicrotask(() => {
          if (bytes[2] === 0x41) {
            if (bytes[4] === (ZFrame.FILE ^ 0x40)) {
              answer(hexHeader(ZFrame.RPOS, packPosition(0)));
            }
          } else if (kind === "02") answer(hexHeader(ZFrame.ACK));
          else if (kind === "0b") {
            answer(hexHeader(ZFrame.RINIT, Uint8Array.of(0, 0, 0, 0x23)));
          } else if (kind === "08") answer(hexHeader(ZFrame.FIN));
        });
      },
    });
    controller.feed(latin1("**\x18B0100000023be50\r\x8a\x11"));
    controller.sendFiles([new File(["abc"], "a"), new File(["defg"], "b")]);
    await vi.waitFor(() => expect(sent.at(-1)).toEqual({ type: "zend" }));
    expect(
      states.flatMap((s) => (s.phase === "sending" ? [[s.name, s.done]] : [])),
    ).toEqual([
      ["a", 0],
      ["a", 3],
      ["b", 7],
    ]);
    expect(waited).toHaveBeenCalledTimes(3);
    expect(sent.at(-2)?.data).toBe(btoa("OO"));
  });

  it("stops quietly when the socket is replaced", () => {
    const { controller, sent } = setUp();
    controller.feed(latin1("**\x18B00000000000000\r\x8a\x11"));
    const before = sent.length;
    controller.attach({ send: (m) => sent.push(m), write: () => undefined });
    controller.dispose();
    controller.feed(bytesToBase64(dataPacket(Uint8Array.of(1), ZEnd.LAST)));
    expect(sent.length).toBe(before);
  });
});
