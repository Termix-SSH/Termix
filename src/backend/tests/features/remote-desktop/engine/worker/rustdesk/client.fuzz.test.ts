/** A hostile RustDesk ID server or device. */
import assert from "node:assert";
import crypto from "node:crypto";
import type net from "node:net";
import { Duplex } from "node:stream";
import zlib from "node:zlib";
import nacl from "tweetnacl";
import * as fc from "fast-check";
import { fuzz, hostile } from "../../../../../fuzz/harness.js";
import {
  PbMessage,
  PbWriter,
} from "../../../../../../features/remote-desktop/engine/worker/rustdesk/pb.js";
import * as messages from "../../../../../../features/remote-desktop/engine/worker/rustdesk/messages.js";
import {
  FrameReader,
  frameHeader,
  type Connection,
} from "../../../../../../features/remote-desktop/engine/worker/rustdesk/transport.js";
import {
  relayRoute,
  secure,
  RustDeskError,
} from "../../../../../../features/remote-desktop/engine/worker/rustdesk/handshake.js";
import { RustDeskClient } from "../../../../../../features/remote-desktop/engine/worker/rustdesk/client.js";
import { parseAddress } from "../../../../../../features/remote-desktop/engine/worker/rustdesk/address.js";
import { Display } from "../../../../../../features/remote-desktop/engine/worker/display.js";
import { Output } from "../../../../../../features/remote-desktop/engine/worker/output.js";
import { type RemoteHost } from "../../../../../../features/remote-desktop/engine/worker/remote.js";
import { Settings } from "../../../../../../features/remote-desktop/engine/worker/settings.js";

const { MSG, MISC } = messages;
const w = () => new PbWriter();
const msg = (field: number, body: PbWriter) =>
  Buffer.from(w().message(field, body).finish());

/** Several frames in one input, each with its length in front. */
const framed = (...parts: Uint8Array[]) =>
  Buffer.concat(parts.flatMap((p) => [frameHeader(p.length), p]));

const display = (width: number, height: number) =>
  w().sint(1, 0).sint(2, 0).uint(3, width).uint(4, height).string(5, "one");
const peerInfo = (width: number, height: number) =>
  w()
    .string(1, "user")
    .string(3, "Linux")
    .message(4, display(width, height))
    .message(4, display(800, 600))
    .string(7, "1.4.3");
const video = w().message(
  1,
  w()
    .bytes(1, Buffer.from([0, 0, 0, 1, 0x67, 1, 2, 3]))
    .bool(2, true),
);

const GOOD = [
  msg(MSG.hash, w().string(1, "salt").string(2, "challenge")),
  msg(MSG.loginResponse, w().message(2, peerInfo(1024, 768))),
  msg(MSG.loginResponse, w().string(1, "2FA Required")),
  msg(MSG.videoFrame, w().message(messages.VIDEO.h264, video)),
  msg(MSG.videoFrame, w().message(messages.VIDEO.vp9, video)),
  msg(
    MSG.cursorData,
    w()
      .uint(1, 7)
      .uint(4, 2)
      .uint(5, 2)
      .bytes(6, zlib.zstdCompressSync(Buffer.alloc(16, 9))),
  ),
  msg(MSG.clipboard, w().bytes(2, Buffer.from("copied"))),
  msg(
    MSG.multiClipboards,
    w().message(1, w().bool(1, true).bytes(2, zlib.zstdCompressSync("zipped"))),
  ),
  msg(
    MSG.misc,
    w().message(
      MISC.switchDisplay,
      w().uint(1, 1).uint(4, 640).uint(5, 480).bool(6, true),
    ),
  ),
  msg(MSG.misc, w().message(MISC.audioFormat, w().uint(1, 48000).uint(2, 2))),
  msg(MSG.audioFrame, w().bytes(1, Buffer.from([0xf8, 0xff, 0xfe]))),
  msg(MSG.testDelay, w().uint(1, 5)),
  msg(MSG.messageBox, w().string(1, "info").string(3, "hello")),
];

const value = fc.oneof(
  fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }),
  fc.constantFrom(0n, 1n, 2n, 0x7fffffffn, 0x80000000n, 0xffffffffn),
);

/** Protobuf that nests, with field numbers the client reads. */
const tree = fc.letrec<{ message: Uint8Array }>((tie) => ({
  message: fc
    .array(
      fc.tuple(
        fc.oneof(
          fc.integer({ min: 1, max: 16 }),
          fc.constantFrom(19, 21, 25, 27, 28, 30),
        ),
        fc.oneof(
          { depthSize: "small" },
          value,
          fc.uint8Array({ maxLength: 16 }),
          tie("message"),
        ),
      ),
      { maxLength: 6 },
    )
    .map((fields) => {
      const out = w();
      for (const [field, v] of fields) {
        if (typeof v === "bigint") out.uint(field, v);
        else out.bytes(field, v);
      }
      return out.finish();
    }),
})).message;

/** Real message shapes with odd values inside. */
const oneMessage = fc.oneof(
  fc.constantFrom(...GOOD),
  tree.map((m) => Buffer.from(m)),
  fc
    .tuple(fc.constantFrom(...Object.values(MSG)), tree)
    .map(([field, body]) => Buffer.from(w().bytes(field, body).finish())),
  fc
    .tuple(value, value, value, fc.boolean())
    .map(([width, height, current, switched]) =>
      switched
        ? msg(
            MSG.misc,
            w().message(
              MISC.switchDisplay,
              w().uint(1, current).uint(4, width).uint(5, height),
            ),
          )
        : msg(
            MSG.peerInfo,
            w().message(4, w().uint(3, width).uint(4, height)).uint(5, current),
          ),
    ),
  value.map((channels) =>
    msg(MSG.misc, w().message(MISC.audioFormat, w().uint(2, channels))),
  ),
);

const session = fc
  .array(oneMessage, { maxLength: 12 })
  .map((parts) => framed(...parts));

/** Every reader, on whatever fields the input has. */
function read(m: PbMessage, depth = 0): void {
  messages.readPunchHoleResponse(m);
  messages.readRelayResponse(m);
  messages.readPeerInfo(m);
  messages.readSwitchDisplay(m);
  messages.readVideoFrame(m);
  messages.readCursorData(m);
  for (const [field, list] of m.fields) {
    m.int(field);
    m.sint(field);
    m.string(field);
    for (const v of list) {
      if (depth < 4 && v instanceof Uint8Array) {
        try {
          read(PbMessage.decode(v), depth + 1);
        } catch {
          // Plain bytes, not a message.
        }
      }
    }
  }
}

fuzz({
  name: "rustdesk-messages",
  input: hostile(GOOD, { make: oneMessage }),
  run(input) {
    const address = parseAddress(input.toString("latin1", 0, 300), 21116);
    assert(typeof address.host === "string");
    messages.readIdPk(input);
    read(PbMessage.decode(input));
  },
});

fuzz({
  name: "rustdesk-frames",
  input: hostile([framed(...GOOD)], { make: session }),
  run(input) {
    // The same frames come out however the stream is cut.
    const whole = new FrameReader().push(input);
    const size = 1 + ((input[0] ?? 0) % 50);
    const reader = new FrameReader();
    const cut: Buffer[] = [];
    for (let at = 0; at < input.length; at += size) {
      cut.push(...reader.push(input.subarray(at, at + size)));
    }
    assert.deepStrictEqual(cut, whole);
  },
});

function fakeHost(): RemoteHost {
  const out = new Output({ post: () => {} });
  return {
    out,
    display: new Display(out, { rgbaPng: () => new Uint8Array(0) }),
    wasm: null as never,
    settings: new Settings({ password: "secret", codecs: "vp9 av1" }),
    drive: null,
    log: () => {},
    ready: () => {},
    fail: () => {},
    closed: () => {},
    clipboard: () => {},
    sendFile: () => {},
    audio: () => {},
  };
}

fuzz({
  name: "rustdesk-session",
  input: hostile([framed(...GOOD), framed(GOOD[1], GOOD[3], GOOD[5])], {
    make: session,
  }),
  errors: ["RustDeskError"],
  run(input) {
    const host = fakeHost();
    const client = new RustDeskClient(host) as unknown as {
      receive(frame: Uint8Array, peerId: string): void;
      stop(): void;
    };
    try {
      for (const frame of new FrameReader().push(input)) {
        // As onFrame does, one bad message does not end the session.
        try {
          client.receive(frame, "123456789");
        } catch (error) {
          if ((error as Error).constructor !== Error) throw error;
        }
      }
      host.out.flush();
    } finally {
      client.stop();
      host.display.resize(0, 0);
    }
  },
});

/** A device's first answer, signed the way a real one is. */
const signKeys = nacl.sign.keyPair.fromSeed(
  crypto.createHash("sha256").update("fuzz sign").digest(),
);
const boxKeys = nacl.box.keyPair.fromSecretKey(
  crypto.createHash("sha256").update("fuzz box").digest(),
);
const idPk = w()
  .string(1, "123456789")
  .bytes(2, boxKeys.publicKey)
  .uint(4, 1)
  .finish();
const signed = nacl.sign(idPk, signKeys.secretKey);

fuzz({
  name: "rustdesk-handshake",
  input: hostile(
    [
      msg(MSG.signedId, w().bytes(1, signed)),
      msg(MSG.hash, w().string(1, "salt")),
    ],
    {
      make: tree.map((body) =>
        msg(MSG.signedId, w().bytes(1, nacl.sign(body, signKeys.secretKey))),
      ),
    },
  ),
  errors: ["RustDeskError"],
  async run(input) {
    const conn: Connection = {
      send: () => {},
      next: () => Promise.resolve(input),
      setCipher: () => {},
      onFrame: () => {},
      onClose: () => {},
      close: () => {},
    };
    const serverPk = Buffer.from(signKeys.publicKey).toString("base64");
    for (const direct of [false, true]) {
      // Through an ID server the input is also what the server signed.
      const signedPk = input.length > 64 ? input : signed;
      await secure(
        conn,
        "123456789",
        { conn, signedPk },
        { key: serverPk, direct, idServer: "id", allowPlain: true },
      ).catch((error: Error) => {
        if (!(error instanceof RustDeskError) && error.constructor !== Error) {
          throw error;
        }
      });
    }
  },
});

const uuid = "6f1c1c0e-1111-4222-8333-444455556666";
const { RV } = messages;
const relayAnswer = (server: string, id: string) =>
  msg(RV.relayResponse, w().string(2, id).string(3, server));
const punchAnswer = (server: string) =>
  msg(
    RV.punchHoleResponse,
    w()
      .bytes(1, Buffer.from([1, 2, 3, 4]))
      .bytes(2, signed)
      .string(4, server),
  );

/** A server that sends its bytes to every connection and hangs up. */
class FakeServer extends Duplex {
  constructor(private readonly answer: Buffer) {
    super({ allowHalfOpen: false });
    setImmediate(() => this.emit("connect"));
  }
  setNoDelay() {}
  setKeepAlive() {}
  _write(_chunk: Buffer, _encoding: string, done: () => void) {
    done();
  }
  _read() {
    this.push(this.answer);
    this.push(null);
  }
}

fuzz({
  name: "rustdesk-route",
  input: hostile(
    [
      framed(relayAnswer("relay.example:21117", uuid)),
      framed(punchAnswer("relay.example")),
      framed(msg(RV.keyExchange, w()), relayAnswer("[::1]:1", uuid)),
      framed(msg(RV.punchHoleResponse, w().uint(3, 2))),
    ],
    {
      make: fc
        .array(
          fc
            .tuple(fc.constantFrom(...Object.values(RV)), tree)
            .map(([field, body]) => w().bytes(field, body).finish()),
          { maxLength: 6 },
        )
        .map((parts) => framed(...parts)),
    },
  ),
  errors: ["RustDeskError"],
  async run(input) {
    const dialed: string[] = [];
    const sockets: FakeServer[] = [];
    const dial = (host: string) => {
      dialed.push(host);
      const socket = new FakeServer(input);
      sockets.push(socket);
      return socket as unknown as net.Socket;
    };
    try {
      const route = await relayRoute({
        peerId: "123456789",
        idServer: "id.example",
        relayServer: "",
        key: "key",
        dial,
        timeoutMs: 1000,
      });
      assert(dialed.length >= 2);
      route.conn.close();
    } finally {
      // One look up, at most one request for a relay, then the relay.
      assert(dialed.length <= 3);
      await new Promise((resolve) => setImmediate(resolve));
      assert(sockets.every((socket) => socket.destroyed));
    }
  },
});
