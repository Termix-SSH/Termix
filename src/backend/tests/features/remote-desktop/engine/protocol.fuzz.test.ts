/** What a browser or a viewer sends on the display socket. */
import assert from "node:assert";
import * as fc from "fast-check";
import { fuzz, hostile } from "../../../fuzz/harness.js";
import {
  encode,
  Parser,
  type Instruction,
} from "../../../../features/remote-desktop/engine/protocol.js";

const text = fc.oneof(
  fc.string({ maxLength: 40 }),
  fc.string({ unit: "binary", maxLength: 20 }),
  fc.constantFrom("", "10", "😀", "\0", ",;.", "1.a;"),
);
const instructions = fc.array(
  fc.tuple(text, fc.array(text, { maxLength: 6 })),
  { maxLength: 6 },
);

/** What came out before the parser gave up, and why it did. */
function read(pieces: string[]) {
  const parser = new Parser(4096);
  const out: Instruction[] = [];
  try {
    for (const piece of pieces) out.push(...parser.receive(piece));
    return { out, failed: false };
  } catch (error) {
    if ((error as Error).constructor !== Error) throw error;
    return { out, failed: true };
  }
}

fuzz({
  name: "browser-instructions",
  input: hostile(
    [
      encode("mouse", 10, 20, 1) + encode("key", 65, 1),
      encode("clipboard", 0, "text/plain") + encode("blob", 0, "aGVsbG8="),
      encode("", "ping", 123) + encode("size", 1024, 768),
      encode("argv", 1, "text/plain", "é😀"),
    ],
    {
      make: instructions.map((list) =>
        Buffer.from(list.map(([op, args]) => encode(op, ...args)).join("")),
      ),
      words: [".", ",", ";", "0.", "999999999.", "😀", "-1."],
    },
  ),
  run(input) {
    const sent = input.toString("utf8");
    const whole = read([sent]);
    const size = 1 + ((input[0] ?? 0) % 9);
    const pieces: string[] = [];
    for (let at = 0; at < sent.length; at += size) {
      pieces.push(sent.slice(at, at + size));
    }
    const cut = read(pieces);
    assert.strictEqual(cut.failed, whole.failed);
    if (whole.failed) return;
    assert.deepStrictEqual(cut.out, whole.out);
    // What was understood means the same when written again.
    const again = whole.out.map((i) => encode(i.opcode, ...i.args)).join("");
    assert.deepStrictEqual(read([again]).out, whole.out);
  },
});
