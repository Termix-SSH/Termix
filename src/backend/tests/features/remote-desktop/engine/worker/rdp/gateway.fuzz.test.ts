/** A hostile RD Gateway: its packets, its login challenges, its certificate. */
import assert from "node:assert";
import { Duplex } from "node:stream";
import { beforeAll } from "vitest";
import * as fc from "fast-check";
import { fuzz, hostile } from "../../../../../fuzz/harness.js";
import { wasmBytes } from "../../wasm-bytes.js";
import {
  loadWasm,
  type Wasm,
} from "../../../../../../features/remote-desktop/engine/worker/wasm.js";
import * as p from "../../../../../../features/remote-desktop/engine/worker/rdp/gateway/packets.js";
import {
  challengeFor,
  logIn,
  splitChallenges,
} from "../../../../../../features/remote-desktop/engine/worker/rdp/gateway/login.js";
import { channelBinding } from "../../../../../../features/remote-desktop/engine/worker/rdp/gateway/certificate.js";
import { GatewayTunnel } from "../../../../../../features/remote-desktop/engine/worker/rdp/gateway/tunnel.js";
import { Sockets } from "../../../../../../features/remote-desktop/engine/worker/rdp/gateway/transport.js";

let wasm: Wasm;
beforeAll(() => {
  wasm = loadWasm(new WebAssembly.Module(wasmBytes as BufferSource));
});

const u16 = (v: number) => Buffer.from([v & 0xff, (v >> 8) & 0xff]);
const u32 = (v: number) =>
  Buffer.concat([u16(v & 0xffff), u16((v >>> 16) & 0xffff)]);
const text = (s: string) => {
  const body = Buffer.from(`${s}\0`, "utf16le");
  return Buffer.concat([u16(body.length), body]);
};

const { Packet } = p;
const SETUP = [
  p.encodePacket(Packet.HANDSHAKE_RESPONSE, u32(0), Buffer.from([1, 0, 0, 0])),
  p.encodePacket(
    Packet.TUNNEL_RESPONSE,
    u16(1),
    u32(0),
    u16(0x13),
    u16(0),
    u32(7),
    u32(8),
    text("read me"),
  ),
  p.encodePacket(Packet.TUNNEL_AUTH_RESPONSE, u32(0)),
  p.encodePacket(Packet.CHANNEL_RESPONSE, u32(0)),
];
const LATER = [
  p.data(Buffer.from("rdp bytes")),
  p.encodePacket(Packet.SERVICE_MESSAGE, text("maintenance at noon")),
  p.encodePacket(Packet.REAUTH, u32(1), u32(0)),
  p.keepalive(),
  p.encodePacket(Packet.CLOSE_CHANNEL, u32(0x4ca)),
  p.encodePacket(Packet.CLOSE_CHANNEL, u32(0x80075a)),
];

const packet = fc
  .tuple(
    fc.oneof(
      fc.constantFrom(...Object.values(Packet)),
      fc.nat({ max: 0xffff }),
    ),
    fc.oneof(
      fc.uint8Array({ maxLength: 40 }).map((b) => Buffer.from(b)),
      fc.constant(u32(0)),
      fc.string().map(text),
    ),
  )
  .map(([type, body]) => p.encodePacket(type, body));

const stream = fc
  .record({
    setup: fc.integer({ min: 0, max: SETUP.length }),
    rest: fc.array(fc.oneof(fc.constantFrom(...SETUP, ...LATER), packet), {
      maxLength: 12,
    }),
  })
  .map(({ setup, rest }) => Buffer.concat([...SETUP.slice(0, setup), ...rest]));

const inputs = hostile([Buffer.concat([...SETUP, ...LATER])], { make: stream });

/** Cut into pieces as small as one byte, but never more than a few thousand. */
function chunks(input: Buffer): Buffer[] {
  const size = Math.max(
    1 + ((input[0] ?? 0) % 64) * ((input[1] ?? 0) % 8),
    Math.ceil(input.length / 4096),
  );
  const out: Buffer[] = [];
  for (let at = 0; at < input.length; at += size) {
    out.push(input.subarray(at, at + size));
  }
  return out;
}

const READERS = [
  p.readHandshake,
  p.readTunnel,
  p.readTunnelAuth,
  p.readChannel,
  p.readData,
  p.readServiceMessage,
  p.readReauth,
  p.readClose,
];

fuzz({
  name: "rd-gateway-packets",
  input: inputs,
  errors: ["GatewayError"],
  run(input) {
    const reader = new p.PacketReader();
    const packets = chunks(input).flatMap((chunk) => reader.push(chunk));
    for (const { body } of packets) {
      for (const read of READERS) {
        try {
          read(body);
        } catch (error) {
          if (!(error instanceof p.GatewayError)) throw error;
        }
      }
    }
  },
});

fuzz({
  name: "rd-gateway-tunnel",
  input: inputs,
  // Each one is a whole tunnel, so the normal run has fewer of them.
  runs: 100,
  errors: ["GatewayError", "GatewayQuestionError"],
  async run(input) {
    const link = new Duplex({ read() {}, write: (_c, _e, done) => done() });
    const sockets = new Sockets();
    // A renewal dials again; port 1 on this machine refuses at once.
    const tunnel = new GatewayTunnel(
      {
        target: { host: "desk", port: 3389 },
        consent: "",
        canAsk: false,
        host: "gateway",
        port: 443,
        dialHost: "127.0.0.1",
        dialPort: 1,
        trustedCertificate: "",
        account: { username: "u", domain: "", password: "p" },
        clientName: "termix",
        kdcUrl: "",
        wasm,
        network: () => new Uint8Array(0),
        log: () => {},
      },
      sockets,
      { stream: link, kind: "websocket", server: "" },
    );
    tunnel.on("error", () => {});
    tunnel.on("data", () => {});
    const opening = tunnel.establish();
    for (const chunk of chunks(input)) link.push(chunk);
    link.push(null);
    try {
      await opening;
    } finally {
      tunnel.destroy();
      sockets.destroy();
    }
  },
});

/** An NTLM CHALLENGE, the answer a gateway gives to the first NTLM token. */
function ntlmChallenge(): Buffer {
  const name = Buffer.from("DOMAIN", "utf16le");
  const info = Buffer.concat([u16(2), u16(name.length), name, u32(0)]);
  const fields = (length: number, at: number) =>
    Buffer.concat([u16(length), u16(length), u32(at)]);
  return Buffer.concat([
    Buffer.from("NTLMSSP\0"),
    u32(2),
    fields(name.length, 56),
    u32(0xe2898235),
    Buffer.from("0123456789abcdef", "hex"),
    Buffer.alloc(8),
    fields(info.length, 56 + name.length),
    Buffer.from([10, 0, 0x61, 0x4a, 0, 0, 0, 15]),
    name,
    info,
  ]);
}

/** One DER value. */
function tlv(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const length =
    body.length < 128
      ? [body.length]
      : [0x82, body.length >> 8, body.length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}

/** The SPNEGO answer that carries the same challenge. */
const spnegoChallenge = tlv(
  0xa1,
  tlv(
    0x30,
    tlv(0xa0, tlv(0x0a, Buffer.from([1]))),
    tlv(0xa1, tlv(0x06, Buffer.from("2b06010401823702020a", "hex"))),
    tlv(0xa2, tlv(0x04, ntlmChallenge())),
  ),
);

fuzz({
  name: "rd-gateway-login",
  input: hostile([ntlmChallenge(), spnegoChallenge], {
    words: ["NTLMSSP\0", Buffer.from([0x30, 0x82, 0xff, 0xff])],
  }),
  errors: ["GatewayError"],
  runs: 150,
  async run(input) {
    for (const scheme of ["NTLM", "Negotiate"]) {
      await logIn(
        (authorization) =>
          Promise.resolve({
            status: 401,
            headers: {},
            challenges: [
              authorization
                ? `${scheme} ${input.toString("base64")}`
                : `${scheme}`,
            ],
          }),
        {
          account: { username: "u", domain: "D", password: "p" },
          gateway: "gateway",
          clientName: "termix",
          kdcUrl: "",
          channelBinding: Buffer.from("tls-server-end-point:x"),
          wasm,
          network: () => {
            throw new Error("no KDC");
          },
          log: () => {},
        },
      ).catch((error: Error) => {
        if (!(error instanceof p.GatewayError)) throw error;
      });
    }
  },
});

fuzz({
  name: "rd-gateway-headers",
  input: hostile(
    [
      'Negotiate abc==, NTLM, Basic realm="a, b"',
      Buffer.from("308201223081caa0030201023012", "hex"),
    ],
    { words: ['"', ",", "\\", " ", "NTLM"] },
  ),
  run(input) {
    // Node caps headers at 16 KB.
    const header = input.toString("latin1", 0, 16384);
    const offered = splitChallenges([header]);
    challengeFor(offered, "NTLM");
    assert(channelBinding(input).length > 20);
  },
});
