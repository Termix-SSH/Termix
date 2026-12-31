/**
 * ZMODEM frames come from whatever runs on the server, and can show up in any
 * output.
 */
import assert from "node:assert";
import {
  binaryHeader,
  dataPacket,
  detectStart,
  FrameReader,
  hexHeader,
  MAX_PACKET,
  packPosition,
  ZEnd,
  ZFrame,
  ZmodemError,
} from "@/features/ssh-terminal/terminal/zmodem-frames";
import {
  MAX_STRAY_TEXT,
  ReceiveSession,
  safeFileName,
  SendSession,
} from "@/features/ssh-terminal/terminal/zmodem-session";
import { fuzz, hostile } from "../../../../backend/tests/fuzz/harness";

const bytes = (text: string) => new TextEncoder().encode(text);
const join = (...parts: Uint8Array[]) =>
  Buffer.concat(parts.map((part) => Buffer.from(part)));

/** What `sz` sends for one small file. */
const download = join(
  hexHeader(ZFrame.RQINIT),
  binaryHeader(ZFrame.FILE),
  dataPacket(bytes("notes.txt\x005 0 0\x00"), ZEnd.LAST_ACK),
  binaryHeader(ZFrame.DATA, packPosition(0)),
  dataPacket(bytes("hello"), ZEnd.LAST),
  hexHeader(ZFrame.EOF, packPosition(5)),
  hexHeader(ZFrame.FIN),
  bytes("OO$ "),
);

/** What `rz` answers while a file goes up. */
const upload = join(
  hexHeader(ZFrame.ACK),
  hexHeader(ZFrame.RPOS, packPosition(0)),
  hexHeader(ZFrame.RINIT, Uint8Array.of(0, 0, 0, 0x23)),
  hexHeader(ZFrame.FIN),
);

const words = [
  Buffer.from([0x18]),
  Buffer.from([0x18, 0x18, 0x18, 0x18, 0x18]),
  Buffer.from([0x2a, 0x2a, 0x18, 0x42]),
  Buffer.from([0x2a, 0x18, 0x41]),
  Buffer.from([0x2a, 0x18, 0x43]),
  Buffer.from([0x18, ZEnd.LAST]),
  Buffer.from([0x18, ZEnd.MORE_ACK]),
  Buffer.from("OO"),
  Buffer.from("../../"),
  Buffer.alloc(2000, 0x41),
] as unknown as string[];

const session = () => {
  const io = { sent: 0, written: 0, ended: false };
  return {
    io,
    hooks: {
      send: (out: Uint8Array) => (io.sent += out.length),
      write: (out: Uint8Array) => (io.written += out.length),
      onEnd: () => (io.ended = true),
    },
  };
};

/** Fed in pieces, as a socket would. */
function feed(input: Buffer, take: (piece: Uint8Array) => void): void {
  const size = (input[input.length - 1] ?? 0) + 1;
  for (let at = 0; at < input.length; at += size) {
    take(new Uint8Array(input.subarray(at, at + size)));
  }
}

fuzz({
  name: "zmodem-receive",
  input: hostile([download], { words }),
  errors: ["ZmodemError", "ZmodemCancelled"],
  run(input) {
    detectStart(new Uint8Array(input));
    const { io, hooks } = session();
    const receive = new ReceiveSession(hooks, {
      progress: (name) => assert.strictEqual(name, safeFileName(name)),
      file: (content, name) => {
        assert(!/[\\/]/.test(name) && name !== "..");
        assert(content.size <= input.length);
      },
    });
    try {
      feed(input, (piece) => receive.consume(piece));
      assert(io.written <= input.length + MAX_STRAY_TEXT);
    } finally {
      receive.drop();
    }
  },
});

fuzz({
  name: "zmodem-send",
  input: hostile([upload], { words }),
  errors: ["ZmodemError", "ZmodemCancelled"],
  async run(input) {
    const found = detectStart(new Uint8Array(input));
    const first =
      found.kind === "start"
        ? found.header
        : { type: ZFrame.RINIT, value: Uint8Array.of(0, 0, 0, 0x23) };
    const { hooks } = session();
    const send = new SendSession(hooks, first);
    // It waits for the host's answers, which the input plays.
    send
      .sendFiles([new File(["hello"], "a.txt")], () => {})
      .catch((error) => assert(error instanceof ZmodemError));
    try {
      for (let at = 0; at < input.length; at += 40) {
        send.consume(new Uint8Array(input.subarray(at, at + 40)));
        await Promise.resolve();
      }
    } finally {
      send.drop();
    }
  },
});

fuzz({
  name: "zmodem-written",
  input: hostile([Buffer.from("\x0a\x00\x00\x00\x00hello\x18\x11\x13\xff")]),
  run(input) {
    const type = (input[0] ?? 0) % 13;
    const value = new Uint8Array(4);
    value.set(input.subarray(1, 5));
    const payload = new Uint8Array(input.subarray(5, 5 + MAX_PACKET));
    const read: unknown[] = [];
    const reader = new FrameReader({
      header: (header) => read.push([header.type, [...header.value]]),
      packet: (data, end) => read.push([end, [...data]]),
      text: () => {},
    });
    // Both ways of writing a header, each with its packet when it takes one.
    const takesData: number[] = [ZFrame.SINIT, ZFrame.FILE, ZFrame.DATA];
    const packet = takesData.includes(type)
      ? dataPacket(payload, ZEnd.LAST)
      : new Uint8Array(0);
    reader.read(
      join(hexHeader(type, value), packet, binaryHeader(type, value), packet),
    );
    const once = [
      [type, [...value]],
      ...(packet.length ? [[ZEnd.LAST, [...payload]]] : []),
    ];
    assert.deepStrictEqual(read, [...once, ...once]);
  },
});
