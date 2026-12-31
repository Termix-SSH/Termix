import assert from "node:assert";
import {
  desktopParser,
  parseTerminal,
  parseText,
  type FrameParser,
} from "@/features/session-recording/player/frames";
import { fuzz, hostile } from "../../../../backend/tests/fuzz/harness";

/** What a parser left over has to fit in what it was given. */
function check(parser: FrameParser<unknown>, input: Buffer): void {
  for (const last of [false, true]) {
    const { frames, rest } = parser(input, 100, last);
    assert.ok(rest >= 0 && rest <= input.length);
    for (const frame of frames) {
      assert.ok(frame.end > 100 - 1 && frame.end <= 100 + input.length);
    }
  }
}

fuzz({
  name: "player-terminal",
  input: hostile(
    [
      '{"version":2,"width":80,"height":24}\n[0.1,"o","hi\\r\\n"]\n[1,"r","100x30"]\n',
    ],
    { words: ['[1,"o","', '[1,"r","', "x", '"]\n', "null\n", "1e999"] },
  ),
  run: (input) => {
    check(parseTerminal, input);
    check(parseText, input);
  },
});

fuzz({
  name: "player-desktop",
  input: hostile(
    ["4.size,1.0,4.1024,3.768;4.sync,4.1000;5.mouse,1.1,1.2,1.0,4.1200;"],
    { words: ["99999999.", "4.sync,", "4.blob,", ",", ";", ".", "\x80"] },
  ),
  run: (input) => check(desktopParser(1000), input),
});
