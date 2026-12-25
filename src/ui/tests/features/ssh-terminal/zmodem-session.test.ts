import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  binaryHeader,
  dataPacket,
  detectStart,
  FrameReader,
  hexHeader,
  MAX_PACKET,
  packPosition,
  readPosition,
  ZEnd,
  ZFrame,
  ZmodemError,
  type ZHeader,
} from "../../../features/ssh-terminal/terminal/zmodem-frames";
import {
  MAX_DOWNLOAD,
  MAX_STRAY_TEXT,
  ReceiveSession,
  safeFileName,
  SendSession,
} from "../../../features/ssh-terminal/terminal/zmodem-session";

const latin1 = (text: string) =>
  Uint8Array.from(text, (char) => char.charCodeAt(0));
const utf8 = (text: string) => new TextEncoder().encode(text);
const READY = Uint8Array.of(0, 0, 0, 0x23);

function readAll(bytes: Uint8Array, step = bytes.length) {
  const headers: ZHeader[] = [];
  const packets: { payload: Uint8Array; end: number }[] = [];
  let text = "";
  const reader = new FrameReader({
    header: (header) => headers.push(header),
    packet: (payload, end) => packets.push({ payload, end }),
    text: (part) => (text += String.fromCharCode(...part)),
  });
  for (let at = 0; at < bytes.length; at += step) {
    reader.read(bytes.slice(at, at + step));
  }
  return { headers, packets, text };
}

function concat(...parts: Uint8Array[]): Uint8Array {
  return Uint8Array.from(parts.flatMap((part) => Array.from(part)));
}

describe("ZMODEM frames", () => {
  it("writes the headers lrzsz writes", () => {
    expect(hexHeader(ZFrame.RINIT, READY)).toEqual(
      latin1("**\x18B0100000023be50\r\x8a\x11"),
    );
    expect(hexHeader(ZFrame.FIN)).toEqual(
      latin1("**\x18B0800000000022d\r\x8a"),
    );
  });

  it.each([1, 2, 7, 5000])("reads every byte value in steps of %i", (step) => {
    const payload = Uint8Array.from({ length: 1024 }, (_, i) => i & 0xff);
    const { headers, packets, text } = readAll(
      concat(
        latin1("hi * "),
        binaryHeader(ZFrame.DATA, packPosition(0x18111318)),
        dataPacket(payload, ZEnd.MORE),
        dataPacket(new Uint8Array(0), ZEnd.LAST),
        hexHeader(ZFrame.EOF, packPosition(1024)),
        latin1("bye"),
      ),
      step,
    );
    expect(headers.map((h) => [h.type, readPosition(h)])).toEqual([
      [ZFrame.DATA, 0x18111318],
      [ZFrame.EOF, 1024],
    ]);
    expect(packets[0].payload).toEqual(payload);
    expect(packets.map((p) => p.end)).toEqual([ZEnd.MORE, ZEnd.LAST]);
    expect(text).toBe("hi * bye");
  });

  it("reads data that starts with a line end after a hex header", () => {
    const { packets } = readAll(
      concat(
        hexHeader(ZFrame.SINIT),
        dataPacket(latin1("\r\nx"), ZEnd.LAST_ACK),
      ),
    );
    expect(packets[0].payload).toEqual(latin1("\r\nx"));
  });

  it("reads the two short escapes", () => {
    const seen: Uint8Array[] = [];
    const packet = dataPacket(Uint8Array.of(0x7f, 0xff), ZEnd.LAST);
    const short = concat(
      latin1("\x18\x6c\x18\x6d"),
      packet.slice(packet.indexOf(0x18)),
    );
    const reader = new FrameReader({
      header: () => undefined,
      packet: (payload) => seen.push(payload),
      text: () => undefined,
    });
    reader.read(binaryHeader(ZFrame.DATA));
    reader.read(short);
    expect(seen).toEqual([Uint8Array.of(0x7f, 0xff)]);
  });

  it.each([
    ["a wrong header checksum", latin1("**\x18B0400000000ffff\r\n")],
    ["letters in a hex header", latin1("**\x18B04zz")],
    ["a packet end inside a header", latin1("*\x18A\x18h")],
    ["an unknown escape", concat(binaryHeader(ZFrame.DATA), latin1("\x18!"))],
    [
      "a packet end inside a checksum",
      concat(binaryHeader(ZFrame.DATA), latin1("ab\x18h\x18h")),
    ],
    [
      "a wrong packet checksum",
      concat(binaryHeader(ZFrame.DATA), latin1("ab\x18hzz")),
    ],
  ])("refuses %s", (_, bytes) => {
    expect(() => readAll(bytes)).toThrow(ZmodemError);
  });

  it("refuses a packet that never ends", () => {
    const start = binaryHeader(ZFrame.DATA);
    const most = new Uint8Array(MAX_PACKET).fill(0x61);
    expect(() => readAll(concat(start, most))).not.toThrow();
    expect(() => readAll(concat(start, most, latin1("a")))).toThrow(
      "ZMODEM packet is too big",
    );
  });

  it("survives random bytes", () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 0x7fffffff);
    for (let round = 0; round < 300; round++) {
      const noise = Uint8Array.from({ length: 200 }, () => {
        const pick = random() % 4;
        return pick === 0 ? [0x2a, 0x18, 0x41, 0x42][random() % 4] : random();
      });
      try {
        readAll(concat(binaryHeader(ZFrame.DATA), noise));
      } catch (error) {
        expect(error).toBeInstanceOf(ZmodemError);
      }
    }
  });
});

describe("telling a transfer from text", () => {
  const start = "**\x18B00000000000000\r\x8a\x11";

  it("finds a start with text in front", () => {
    const found = detectStart(latin1(`rz\r${start}`));
    expect(found).toMatchObject({ kind: "start", before: latin1("rz\r") });
  });

  it.each([
    ["other output", "hello"],
    ["text after the header", `${start}more`],
    ["a wrong checksum", "**\x18B00000000001111\r\x8a\x11"],
    ["a header that starts nothing", "**\x18B0800000000022d\r\x8a"],
    ["something that is not hex", "**\x18B00zz"],
  ])("leaves %s alone", (_, text) => {
    expect(detectStart(latin1(text)).kind).toBe("text");
  });

  it("waits while a header is not complete", () => {
    for (let length = 4; length < start.length - 1; length++) {
      expect(detectStart(latin1(start.slice(0, length))).kind).toBe("partial");
    }
  });
});

describe("file names from a host", () => {
  it.each([
    ["notes.txt", "notes.txt"],
    ["/etc/passwd", "passwd"],
    ["..\\..\\run.exe", "run.exe"],
    ["a\u202egpj.exe\u0007", "agpj.exe"],
    ["..", "download"],
    ["dir/", "download"],
    ["", "download"],
    ["x".repeat(5000), "x".repeat(200)],
  ])("%j becomes %j", (raw, clean) => {
    expect(safeFileName(raw)).toBe(clean);
  });
});

describe("receiving", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setUp() {
    const sent: Uint8Array[] = [];
    const written: Uint8Array[] = [];
    const files: [Blob, string][] = [];
    const progress = vi.fn();
    const onEnd = vi.fn();
    const session = new ReceiveSession(
      { send: (b) => sent.push(b), write: (b) => written.push(b), onEnd },
      { progress, file: (blob, name) => files.push([blob, name]) },
    );
    const replies = () =>
      sent.splice(0).map((bytes) => {
        const { headers } = readAll(bytes);
        return [headers[0].type, readPosition(headers[0])];
      });
    return { session, sent, written, files, progress, onEnd, replies };
  }

  const offer = (text: string) =>
    concat(binaryHeader(ZFrame.FILE), dataPacket(utf8(text), ZEnd.LAST_ACK));

  it("takes two files and answers when the sender asks", async () => {
    const { session, files, onEnd, replies, written } = setUp();
    const rinit = [ZFrame.RINIT, readPosition({ type: 1, value: READY })];
    expect(replies()).toEqual([rinit]);
    session.consume(hexHeader(ZFrame.RQINIT));
    expect(replies()).toEqual([rinit]);
    session.consume(
      concat(
        hexHeader(ZFrame.SINIT),
        dataPacket(Uint8Array.of(0), ZEnd.LAST_ACK),
      ),
    );
    expect(replies()).toEqual([[ZFrame.ACK, 0]]);

    session.consume(offer("ü.txt\x006 0 0 0 2 6"));
    session.consume(offer("ü.txt\x006 0 0 0 2 6"));
    expect(replies()).toEqual([
      [ZFrame.RPOS, 0],
      [ZFrame.RPOS, 0],
    ]);
    session.consume(
      concat(
        binaryHeader(ZFrame.DATA),
        dataPacket(utf8("ab"), ZEnd.MORE_ACK),
        dataPacket(utf8("cd"), ZEnd.LAST_ACK),
        binaryHeader(ZFrame.DATA, packPosition(4)),
        dataPacket(utf8("ef"), ZEnd.LAST),
        hexHeader(ZFrame.EOF, packPosition(6)),
      ),
    );
    expect(replies()).toEqual([[ZFrame.ACK, 2], [ZFrame.ACK, 4], rinit]);

    session.consume(
      concat(
        offer("empty"),
        binaryHeader(ZFrame.DATA),
        dataPacket(new Uint8Array(0), ZEnd.LAST),
        hexHeader(ZFrame.EOF),
        hexHeader(ZFrame.FIN),
        latin1("O"),
      ),
    );
    expect(onEnd).not.toHaveBeenCalled();
    session.consume(latin1("O$ "));
    expect(onEnd).toHaveBeenCalledOnce();
    expect(written).toEqual([latin1("$ ")]);
    expect(
      await Promise.all(files.map(async ([b, n]) => [n, await b.text()])),
    ).toEqual([
      ["ü.txt", "abcdef"],
      ["empty", ""],
    ]);
  });

  it("ends by itself when the goodbye never comes", () => {
    const { session, onEnd } = setUp();
    session.consume(hexHeader(ZFrame.FIN));
    vi.advanceTimersByTime(4999);
    expect(onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("refuses a file that says it is too big", () => {
    const { session, files } = setUp();
    expect(() => session.consume(offer(`big\0${MAX_DOWNLOAD + 1} 0`))).toThrow(
      "too big",
    );
    expect(files).toEqual([]);
  });

  it("refuses a file that grows past the limit", () => {
    const { session } = setUp();
    session.consume(offer("a\0" + "1 0"));
    // Skips ahead, since really sending 2 GB takes too long here.
    (session as unknown as { position: number }).position = MAX_DOWNLOAD - 1;
    session.consume(binaryHeader(ZFrame.DATA, packPosition(MAX_DOWNLOAD - 1)));
    session.consume(dataPacket(latin1("a"), ZEnd.MORE));
    expect(() => session.consume(dataPacket(latin1("b"), ZEnd.MORE))).toThrow(
      "too big",
    );
  });

  it("moves a big file out of memory as it arrives", async () => {
    const { session, files } = setUp();
    session.consume(offer("a\0"));
    session.consume(binaryHeader(ZFrame.DATA));
    const packet = dataPacket(new Uint8Array(MAX_PACKET).fill(0x61), ZEnd.MORE);
    for (let i = 0; i < 130; i++) session.consume(packet);
    const held = session as unknown as { freshSize: number; stored: Blob[] };
    expect(held.stored).toHaveLength(1);
    expect(held.freshSize).toBe(2 * MAX_PACKET);
    session.consume(dataPacket(new Uint8Array(0), ZEnd.LAST));
    session.consume(hexHeader(ZFrame.EOF, packPosition(130 * MAX_PACKET)));
    expect(files[0][0].size).toBe(130 * MAX_PACKET);
  });

  it.each([
    ["data nobody asked for", binaryHeader(ZFrame.DATA)],
    ["an unknown header", hexHeader(18)],
    ["a host that gave up", hexHeader(ZFrame.ABORT)],
    ["a host that can't read the file", hexHeader(ZFrame.FERR)],
    [
      "a hole in the file",
      concat(offer("a\0"), binaryHeader(ZFrame.DATA, packPosition(9))),
    ],
    [
      "a wrong end",
      concat(offer("a\0"), hexHeader(ZFrame.EOF, packPosition(9))),
    ],
  ])("refuses %s", (_, bytes) => {
    expect(() => setUp().session.consume(bytes)).toThrow(ZmodemError);
  });

  it("gives up when only text comes", () => {
    const { session, written } = setUp();
    session.consume(new Uint8Array(MAX_STRAY_TEXT).fill(0x61));
    expect(written).toHaveLength(1);
    expect(() => session.consume(latin1("a"))).toThrow("left the transfer");
  });
});

describe("sending", () => {
  function setUp(flags = READY) {
    const onEnd = vi.fn();
    const received: ZHeader[] = [];
    const packets: Uint8Array[] = [];
    let onHeader: (header: ZHeader) => void = () => undefined;
    const reader = new FrameReader({
      header: (header) => {
        received.push(header);
        onHeader(header);
      },
      packet: (payload) => packets.push(payload),
      text: () => undefined,
    });
    const session = new SendSession(
      {
        send: (bytes) => {
          // A cancel, not a frame.
          if (bytes[1] !== bytes[0] || bytes[0] !== 0x18) reader.read(bytes);
        },
        write: () => undefined,
        onEnd,
      },
      { type: ZFrame.RINIT, value: flags },
    );
    const answer = (type: number, position = 0) =>
      queueMicrotask(() =>
        session.consume(hexHeader(type, packPosition(position))),
      );
    return {
      session,
      onEnd,
      received,
      packets,
      answer,
      reply: (handler: typeof onHeader) => (onHeader = handler),
    };
  }

  const AGREED = Uint8Array.of(0, 0, 0, 0x63);

  it("starts where rz asks and starts over when it asks again", async () => {
    const { session, received, packets, reply, answer } = setUp(AGREED);
    const wanted = [2, 1];
    reply(({ type }) => {
      if (type === ZFrame.FILE) answer(ZFrame.RPOS, wanted.shift());
      if (type !== ZFrame.EOF) return;
      if (wanted.length > 0) answer(ZFrame.RPOS, wanted.shift());
      else answer(ZFrame.RINIT);
    });
    const progress = vi.fn();
    const file = new File(["abcdef"], "a b", { lastModified: 8000 });
    await session.sendFiles([file], progress);
    expect(new TextDecoder().decode(packets[0])).toBe("a b\x006 10 0 0 1 6");
    expect(packets.slice(1).map((p) => new TextDecoder().decode(p))).toEqual([
      "cdef",
      "",
      "bcdef",
      "",
    ]);
    expect(received.at(-1)?.type).toBe(ZFrame.EOF);
    session.abort();
  });

  it("starts over when rz asks in the middle", async () => {
    const { session, packets, reply, answer } = setUp(AGREED);
    let asked = false;
    reply(({ type }) => {
      if (type === ZFrame.FILE) answer(ZFrame.RPOS);
      if (type === ZFrame.DATA && !asked) {
        asked = true;
        answer(ZFrame.RPOS, 300_000);
      }
      if (type === ZFrame.EOF) answer(ZFrame.RINIT);
    });
    await session.sendFiles(
      [new File([new Uint8Array(300_010)], "a")],
      vi.fn(),
    );
    expect(packets.at(-2)).toHaveLength(10);
    session.abort();
  });

  it("goes on with the next file when rz skips one", async () => {
    const { session, received, reply, answer } = setUp(AGREED);
    reply(({ type }) => type === ZFrame.FILE && answer(ZFrame.SKIP));
    await session.sendFiles([new File([], "a"), new File([], "b")], vi.fn());
    expect(received.map((h) => h.type)).toEqual([ZFrame.FILE, ZFrame.FILE]);
    session.abort();
  });

  it("stops when rz keeps asking for the same file", async () => {
    const { session, reply, answer } = setUp(AGREED);
    reply(({ type }) => {
      if (type === ZFrame.FILE || type === ZFrame.EOF) answer(ZFrame.RPOS);
    });
    await expect(
      session.sendFiles([new File(["a"], "a")], vi.fn()),
    ).rejects.toThrow("too often");
    session.abort();
  });

  it("refuses a position past the end", async () => {
    const { session, reply, answer } = setUp(AGREED);
    reply(({ type }) => type === ZFrame.FILE && answer(ZFrame.RPOS, 2));
    await expect(
      session.sendFiles([new File(["a"], "a")], vi.fn()),
    ).rejects.toThrow("past the end");
    session.abort();
  });

  it("refuses a file that does not fit a 32 bit position", async () => {
    const { session } = setUp(AGREED);
    const file = { name: "big", size: 2 ** 32, lastModified: 0 } as File;
    await expect(session.sendFiles([file], vi.fn())).rejects.toThrow("4 GB");
    session.abort();
  });

  it("lets go of a send that waits when the transfer ends", async () => {
    const { session, onEnd } = setUp(AGREED);
    const sending = session.sendFiles([new File(["a"], "a")], vi.fn());
    session.abort();
    session.abort();
    await expect(sending).rejects.toThrow("over");
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("keeps rz awake while the user picks files", () => {
    vi.useFakeTimers();
    try {
      const { session, received } = setUp();
      vi.advanceTimersByTime(10_000);
      session.consume(hexHeader(ZFrame.RINIT, READY));
      expect(received.map((h) => h.type)).toEqual([2, 2]);
      session.drop();
      vi.advanceTimersByTime(10_000);
      expect(received).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["file data", concat(binaryHeader(10), dataPacket(latin1("a"), 0x68))],
    ["an unknown header", hexHeader(18)],
  ])("refuses %s from rz", (_, bytes) => {
    const { session } = setUp();
    expect(() => session.consume(bytes)).toThrow(ZmodemError);
    session.drop();
  });
});
