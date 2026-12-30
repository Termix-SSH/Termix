/** A hostile VNC server: anything it sends, before and after the login. */
import zlib from "node:zlib";
import { beforeAll, vi } from "vitest";
import * as fc from "fast-check";
import { wasmBytes } from "../../wasm-bytes.js";
import {
  loadWasm,
  type Wasm,
} from "../../../../../../features/remote-desktop/engine/worker/wasm.js";
import { VncClient } from "../../../../../../features/remote-desktop/engine/worker/vnc/client.js";
import { ByteReader } from "../../../../../../features/remote-desktop/engine/worker/vnc/reader.js";
import { type RemoteHost } from "../../../../../../features/remote-desktop/engine/worker/remote.js";
import { Settings } from "../../../../../../features/remote-desktop/engine/worker/settings.js";
import { fuzz, hostile } from "../../../../../fuzz/harness.js";

let wasm: Wasm;
beforeAll(() => {
  wasm = loadWasm(new WebAssembly.Module(wasmBytes as BufferSource));
});

const noop = () => {};

/** The largest screen is 256 MB by design, and wasm memory never shrinks. */
const SCREEN_MB = 768;

/** Runs the client over a server stream that ends where the input ends. */
async function session(stream: Buffer, settings: Record<string, string>) {
  const host = {
    wasm,
    display: {
      lossless: false,
      resize: noop,
      setSource: noop,
      damage: noop,
      copy: noop,
      cursorDot: noop,
      cursorHidden: noop,
      setCursor: noop,
    },
    settings: new Settings({ hostname: "127.0.0.1", ...settings }),
    log: noop,
    ready: noop,
    fail: noop,
    closed: noop,
    clipboard: noop,
  } as unknown as RemoteHost;
  const client = new VncClient(host);
  const socket = {
    write: () => true,
    setTimeout: noop,
    setKeepAlive: noop,
    destroy: noop,
  };
  const internals = client as unknown as {
    socket: unknown;
    reader: ByteReader;
    startTls(): Promise<void>;
    run(socket: unknown): Promise<void>;
  };
  internals.socket = socket;
  internals.startTls = vi.fn(async () => {});
  internals.reader.push(Buffer.from(stream));
  internals.reader.close(new Error("closed"));
  try {
    await internals.run(socket);
  } finally {
    client.stop();
  }
}

const u8 = (n: number) => Buffer.from([n & 255]);
const u16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
  return b;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};
const text = (s: string) => Buffer.from(s, "latin1");
const cat = (...parts: Buffer[]) => Buffer.concat(parts);

const WIDTH = 80;
const HEIGHT = 70;
const serverInit = cat(
  u16(WIDTH),
  u16(HEIGHT),
  Buffer.alloc(16),
  u32(4),
  text("desk"),
);
/** RFB 3.8 with no password, then the server's screen. */
const prefix = cat(text("RFB 003.008\n"), u8(1), u8(1), u32(0), serverInit);

const rect = (
  x: number,
  y: number,
  w: number,
  h: number,
  encoding: number,
  ...data: Buffer[]
) => cat(u16(x), u16(y), u16(w), u16(h), u32(encoding >>> 0), ...data);

const update = (...rects: Buffer[]) =>
  cat(u8(0), u8(0), u16(rects.length), ...rects);

const zrle = (w: number, h: number, tiles: Buffer) => {
  const packed = zlib.deflateSync(tiles, {
    finishFlush: zlib.constants.Z_SYNC_FLUSH,
  });
  return rect(0, 0, w, h, 16, u32(packed.length), packed);
};

const compactLength = (n: number) =>
  n < 128
    ? u8(n)
    : n < 16384
      ? cat(u8((n & 127) | 128), u8(n >> 7))
      : cat(u8((n & 127) | 128), u8(((n >> 7) & 127) | 128), u8(n >> 14));

const tight = (w: number, h: number, control: number, ...data: Buffer[]) =>
  rect(0, 0, w, h, 7, u8(control), ...data);

const packedTight = (data: Buffer) => {
  const packed = zlib.deflateSync(data, {
    finishFlush: zlib.constants.Z_SYNC_FLUSH,
  });
  return cat(compactLength(packed.length), packed);
};

const pixel = text("\x10\x20\x30\x00");

const messages = [
  update(rect(0, 0, 4, 4, 0, Buffer.alloc(64, 9))),
  update(rect(4, 4, 8, 8, 1, u16(0), u16(0))),
  update(
    rect(0, 0, 20, 20, 2, u32(1), pixel, pixel, u16(1), u16(1), u16(3), u16(3)),
  ),
  update(
    rect(
      0,
      0,
      32,
      16,
      5,
      cat(u8(2 | 4 | 8), pixel, pixel, u8(1), u8(0x11), u8(0x22)),
      cat(u8(8 | 16), u8(1), pixel, u8(0x34), u8(0x11)),
    ),
  ),
  update(zrle(64, 64, cat(u8(1), text("abc")))),
  update(zrle(8, 8, cat(u8(2), text("abcdef"), Buffer.alloc(8, 0x55)))),
  update(zrle(8, 8, cat(u8(128), text("abc"), u8(63)))),
  update(zrle(8, 8, cat(u8(130), text("abcdef"), u8(0x81), u8(62), u8(0)))),
  update(tight(16, 16, 0x80, text("abc"))),
  update(tight(16, 16, 0x00, packedTight(Buffer.alloc(768, 3)))),
  update(
    tight(
      16,
      16,
      0x40,
      u8(1),
      u8(1),
      text("abcdef"),
      packedTight(Buffer.alloc(32, 0xaa)),
    ),
  ),
  update(tight(16, 16, 0x40, u8(2), packedTight(Buffer.alloc(768, 1)))),
  update(tight(2, 2, 0x0f, packedTight(Buffer.alloc(12, 1)))),
  update(rect(1, 1, 8, 8, -239, Buffer.alloc(256, 7), Buffer.alloc(8, 0xff))),
  update(rect(0, 0, 100, 90, -223), rect(0, 0, 0, 0, -224)),
  update(
    rect(0, 0, 90, 80, -308, u8(1), Buffer.alloc(3), u32(7), Buffer.alloc(12)),
  ),
  cat(u8(1), u8(0), u16(0), u16(1), Buffer.alloc(6)),
  u8(2),
  cat(u8(3), Buffer.alloc(3), u32(5), text("hello")),
  // Extended clipboard: caps, notify, request and a provided text.
  cat(u8(3), Buffer.alloc(3), u32(-8 >>> 0), u32((1 << 24) | 1), u32(0)),
  cat(u8(3), Buffer.alloc(3), u32(-4 >>> 0), u32((1 << 27) | 1)),
  cat(u8(3), Buffer.alloc(3), u32(-4 >>> 0), u32((1 << 25) | 1)),
  (() => {
    const body = zlib.deflateSync(cat(u32(3), text("hi\0")));
    return cat(
      u8(3),
      Buffer.alloc(3),
      u32(-(4 + body.length) >>> 0),
      u32((1 << 28) | 1),
      body,
    );
  })(),
  cat(u8(248), Buffer.alloc(3), u32(0x80000000), u8(2), text("ok")),
  u8(150),
];

/** Inflated ZRLE and Tight data, so the decoders see more than zlib errors. */
const unpacked = fc
  .record({
    w: fc.integer({ min: 0, max: WIDTH }),
    h: fc.integer({ min: 0, max: HEIGHT }),
    data: fc.uint8Array({ maxLength: 2000, size: "max" }),
    control: fc.constantFrom(0x00, 0x40, 0x0f, 0x80, 0x90),
    filter: fc.nat({ max: 3 }),
    colours: fc.nat({ max: 255 }),
    zrle: fc.boolean(),
  })
  .map(({ w, h, data, control, filter, colours, zrle: isZrle }) => {
    const bytes = Buffer.from(data);
    if (isZrle) return update(zrle(w, h, bytes));
    if (control === 0x40)
      return update(
        tight(
          w,
          h,
          control,
          u8(filter),
          filter === 1
            ? cat(u8(colours), bytes.subarray(0, (colours + 1) * 3))
            : Buffer.alloc(0),
          packedTight(bytes),
        ),
      );
    if (control >= 0x80)
      return update(tight(w, h, control, compactLength(bytes.length), bytes));
    return update(tight(w, h, control, packedTight(bytes)));
  });

fuzz({
  name: "vnc-updates",
  errors: ["VncError"],
  memoryMb: SCREEN_MB,
  input: hostile(messages, {
    make: fc
      .array(fc.oneof(fc.constantFrom(...messages), unpacked), {
        minLength: 1,
        maxLength: 6,
      })
      .map((list) => Buffer.concat(list)),
  }),
  run: (input) => session(cat(prefix, input), {}),
});

const depths = fc.constantFrom("8", "16", "24");
fuzz({
  name: "vnc-pixel-formats",
  errors: ["VncError"],
  memoryMb: SCREEN_MB,
  input: hostile(messages, { make: unpacked }),
  runs: 150,
  run: async (input) => {
    const depth = fc.sample(depths, { numRuns: 1, seed: input.length })[0];
    await session(cat(prefix, input), {
      "color-depth": depth,
      cursor: "local",
    });
  },
});

const login = {
  none: cat(u8(1), u8(1), u32(0)),
  vnc: cat(u8(1), u8(2), Buffer.alloc(16, 1), u32(0)),
  refused: cat(u8(0), u32(6), text("go awa")),
  ard: cat(
    u8(1),
    u8(30),
    u16(2),
    u16(128),
    Buffer.alloc(128, 0xff),
    Buffer.alloc(128, 0x42),
    u32(0),
  ),
  tight: cat(
    u8(1),
    u8(16),
    u32(1),
    Buffer.alloc(16),
    u32(2),
    cat(u32(2), Buffer.alloc(12)),
    cat(u32(1), Buffer.alloc(12)),
    Buffer.alloc(16, 1),
    u32(0),
  ),
  msLogon: cat(
    u8(1),
    u8(113),
    u32(0),
    u32(5),
    u32(0x7fffffff),
    u32(0xffffffff),
    u32(1),
    u32(2),
    u32(0),
  ),
  venCrypt: cat(
    u8(1),
    u8(19),
    u8(0),
    u8(2),
    u8(0),
    u8(2),
    u32(256),
    u32(261),
    u8(1),
    u32(0),
  ),
};

const handshakes = [
  ...Object.values(login).map((security) =>
    cat(text("RFB 003.008\n"), security, serverInit),
  ),
  cat(text("RFB 003.003\n"), u32(2), Buffer.alloc(16, 1), u32(0), serverInit),
  cat(text("RFB 003.007\n"), u8(1), u8(1), serverInit),
  cat(text("RFB 003.889\n"), login.ard, serverInit),
];

fuzz({
  name: "vnc-handshake",
  errors: ["VncError"],
  memoryMb: SCREEN_MB,
  // Hostile DH numbers reach OpenSSL, which takes a moment to reject some.
  input: hostile(handshakes, {
    words: ["RFB 003.008\n", u32(0xffffffff), u8(30), u8(113), u8(19)],
  }),
  run: async (input) => {
    await session(input, { username: "user", password: "secret" });
    await session(input, { password: "secret" });
  },
});
