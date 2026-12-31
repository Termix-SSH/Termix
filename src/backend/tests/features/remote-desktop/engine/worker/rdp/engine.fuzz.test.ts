/**
 * The Rust engine (IronRDP and ours) as WASM, fed what a hostile RDP server
 * would send. The seed is one xrdp login recorded after TLS: each part has its
 * length in front, and a length of all ones marks the switch to TLS.
 */
import fs from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { fuzz, hostile } from "../../../../../fuzz/harness.js";
import { wasmBytes } from "../../wasm-bytes.js";
import {
  loadWasm,
  type Wasm,
} from "../../../../../../features/remote-desktop/engine/worker/wasm.js";
import { rdpConfig } from "../../../../../../features/remote-desktop/engine/worker/rdp/client.js";
import { Settings } from "../../../../../../features/remote-desktop/engine/worker/settings.js";

let wasm: Wasm;
beforeAll(() => {
  wasm = loadWasm(new WebAssembly.Module(wasmBytes as BufferSource));
});

const session = fs.readFileSync(
  new URL("./fixtures/xrdp-session.bin", import.meta.url),
);

const TLS = 0xffffffff;

function frame(chunk: Buffer | null): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32LE(chunk ? chunk.length : TLS);
  return chunk ? Buffer.concat([head, chunk]) : head;
}

/** The parts of a recording; a broken length takes what is left. */
function parts(input: Buffer): (Buffer | null)[] {
  const out: (Buffer | null)[] = [];
  let at = 0;
  while (at + 4 <= input.length && out.length < 2000) {
    const length = input.readUInt32LE(at);
    at += 4;
    if (length === TLS) out.push(null);
    else {
      out.push(input.subarray(at, at + length));
      at += length;
    }
  }
  return out;
}

const good = parts(session);
const prefix = (count: number) =>
  Buffer.concat(good.slice(0, count).map(frame));
const tail = (from: number) => good.slice(from).map(frame);

function connect(security: string) {
  const settings = new Settings({
    hostname: "desk",
    username: "user",
    password: "secret",
    security,
    width: "800",
    height: "600",
  });
  return new wasm.RdpClient(JSON.stringify(rdpConfig(settings, 0x409, false)), {
    network: () => new Uint8Array(0),
    print: () => {},
  });
}

function replay(input: Buffer, security = "tls"): string[] {
  const rdp = connect(security);
  const seen: string[] = [];
  const drain = () => {
    for (const event of rdp.take_events() as { k: string }[]) {
      seen.push(event.k);
    }
  };
  try {
    rdp.start();
    drain();
    for (const part of parts(input)) {
      if (part) rdp.feed(part);
      else rdp.tls_done(new Uint8Array(64));
      drain();
    }
    return seen;
  } finally {
    rdp.free();
  }
}

/** Mutations inside one part, so the framing still leads somewhere. */
const perPart = hostile(
  good.filter((p): p is Buffer => !!p).map((p) => Buffer.from(p)),
);

fuzz({
  name: "rdp-engine-session",
  // One part of the recording swapped for a broken one, the rest as it was.
  input: perPart.map((broken) => {
    const at = broken.length % good.length;
    const where = good[at] ? at : at - 1;
    return Buffer.concat([
      prefix(where),
      frame(broken),
      ...tail(where + 1).slice(0, 40),
    ]);
  }),
  runs: 100,
  limitMs: 5000,
  run(input) {
    replay(input);
  },
});

fuzz({
  name: "rdp-engine-connect",
  input: hostile([prefix(4), prefix(12)], {
    words: [Buffer.from([3, 0, 0, 11]), frame(null)],
  }),
  runs: 200,
  run(input) {
    for (const security of ["any", "rdp"]) replay(input, security);
  },
});

// The recording must still get somewhere, or the targets above test nothing.
it("replays the recording up to a connected session", () => {
  expect(replay(session)).toContain("connected");
});

fuzz({
  name: "rdp-engine-replay",
  input: hostile([session.subarray(0, 24 * 1024), session]),
  runs: 3,
  run(input) {
    replay(input);
  },
});
