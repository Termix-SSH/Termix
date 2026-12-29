/** A hostile Telnet server: negotiation bytes and terminal escape codes. */
import assert from "node:assert";
import { beforeAll } from "vitest";
import * as fc from "fast-check";
import { fuzz, hostile } from "../../../../../fuzz/harness.js";
import { wasmBytes } from "../../wasm-bytes.js";
import {
  loadWasm,
  type Wasm,
} from "../../../../../../features/remote-desktop/engine/worker/wasm.js";
import {
  IAC,
  SB,
  SE,
  TelnetCodec,
} from "../../../../../../features/remote-desktop/engine/worker/telnet/protocol.js";
import { TelnetClient } from "../../../../../../features/remote-desktop/engine/worker/telnet/client.js";
import { TerminalView } from "../../../../../../features/remote-desktop/engine/worker/telnet/terminal.js";
import { Display } from "../../../../../../features/remote-desktop/engine/worker/display.js";
import { Output } from "../../../../../../features/remote-desktop/engine/worker/output.js";
import { type RemoteHost } from "../../../../../../features/remote-desktop/engine/worker/remote.js";
import { Settings } from "../../../../../../features/remote-desktop/engine/worker/settings.js";

let wasm: Wasm;
beforeAll(() => {
  wasm = loadWasm(new WebAssembly.Module(wasmBytes as BufferSource));
});

/** Cuts the stream in places the input picks, as TCP would. */
function chunks(input: Buffer): Buffer[] {
  const size = 1 + ((input[0] ?? 0) % 64) * ((input[1] ?? 0) % 8);
  const out: Buffer[] = [];
  for (let at = 0; at < input.length; at += Math.max(1, size)) {
    out.push(input.subarray(at, at + Math.max(1, size)));
  }
  return out;
}

const codec = () =>
  new TelnetCodec(
    {
      terminalType: "xterm-256color",
      username: "user",
      size: () => ({ cols: 80, rows: 24 }),
    },
    () => {},
  );

const negotiation = fc
  .array(
    fc.oneof(
      fc
        .tuple(
          fc.integer({ min: 240, max: 255 }),
          fc.constantFrom(0, 1, 3, 24, 31, 39),
        )
        .map(([command, option]) => Buffer.from([IAC, command, option])),
      fc
        .tuple(
          fc.constantFrom(24, 31, 39),
          fc.uint8Array({ maxLength: 8 }),
          fc.boolean(),
        )
        .map(([option, body, ends]) =>
          Buffer.from([IAC, SB, option, ...body, ...(ends ? [IAC, SE] : [])]),
        ),
      fc.string().map((s) => Buffer.from(s)),
    ),
    { maxLength: 40 },
  )
  .map((parts) => Buffer.concat(parts));

fuzz({
  name: "telnet-stream",
  input: hostile(
    [
      Buffer.from([IAC, 253, 24, IAC, SB, 24, 1, IAC, SE, 104, 105]),
      Buffer.from([IAC, 253, 31, IAC, 251, 1, IAC, 253, 39]),
      Buffer.from("login: \x1b[1;32mok\x1b[0m\r\n"),
    ],
    { make: negotiation, words: [Buffer.from([IAC]), Buffer.from([IAC, SB])] },
  ),
  run(input) {
    const reader = codec();
    let out = 0;
    for (const chunk of chunks(input)) out += reader.receive(chunk).length;
    assert(out <= input.length, "more data than came in");
    // What we send must read back as it was.
    const back = codec();
    assert.deepStrictEqual(back.receive(codec().encode(input)), input);
  },
});

const param = fc.oneof(
  fc.nat({ max: 200 }),
  fc.constantFrom(65535, 1000000, 2147483647),
);

/** Escape sequences with odd counts, and text between them. */
const escapes = fc
  .array(
    fc.oneof(
      fc
        .tuple(
          fc.constantFrom("", "?", ">"),
          fc.array(param, { maxLength: 4 }),
          fc.constantFrom("", " ", "'", "$", "!"),
          fc.integer({ min: 0x40, max: 0x7e }),
        )
        .map(
          ([prefix, params, middle, final]) =>
            `\x1b[${prefix}${params.join(";")}${middle}${String.fromCharCode(final)}`,
        ),
      fc
        .tuple(fc.constantFrom("]", "P", "_", "^", "#", "(", "%"), fc.string())
        .map(([kind, text]) => `\x1b${kind}${text}\x07`),
      fc.string({ unit: "binary" }),
      fc.constantFrom(
        "\r\n",
        "\t",
        "\u0301".repeat(50),
        "\u4e16",
        "\x1b[2147483647b",
      ),
    ),
    { maxLength: 30 },
  )
  .map((parts) => Buffer.from(parts.join("")));

fuzz({
  name: "telnet-screen",
  input: hostile(
    [
      "\x1b[2J\x1b[H\x1b[38;5;200mlogin: \x1b[0m",
      "password:\x1b[?25l\x1b[10;20r\x1b[5S\x1b[3L\x1b[2M",
      "a\x1b[40b\x1b[?1049h\u4e16\u754c\x1b]0;title\x07",
    ],
    { make: escapes, words: ["\x1b[", "2147483647", ";", "b", "S", "\x1b]"] },
  ),
  runs: 150,
  memoryMb: 512,
  async run(input) {
    const out = new Output({ post: () => {} });
    const display = new Display(out, { rgbaPng: () => new Uint8Array(0) });
    const host: RemoteHost = {
      out,
      display,
      wasm,
      settings: new Settings({ username: "user", password: "secret" }),
      drive: null,
      log: () => {},
      ready: () => {},
      fail: () => {},
      closed: () => {},
      clipboard: () => {},
      sendFile: () => {},
      audio: () => {},
    };
    const client = new TelnetClient(host) as unknown as {
      codec: TelnetCodec;
      view: TerminalView;
      usernameRegex: RegExp;
      receive(chunk: Buffer): void;
      mouse(x: number, y: number, mask: number): void;
      stop(): void;
    };
    client.codec = codec();
    client.view = new TerminalView(host, 320, 200);
    client.usernameRegex = /[Ll]ogin:/;
    try {
      for (const chunk of chunks(input)) client.receive(chunk);
      await new Promise<void>((resolve) => client.view.term.write("", resolve));
      client.view.render();
      // Selecting reads the text back out of whatever is on screen now.
      client.mouse(0, 0, 1);
      client.mouse(319, 199, 1);
      client.mouse(319, 199, 0);
    } finally {
      client.stop();
      display.resize(0, 0);
    }
  },
});
