/**
 * Host links from a QR code or another page, termix:// links the system hands
 * over, and whatever is pasted into the address box.
 */
import assert from "node:assert";
import { parsePastedAddress } from "@/hosts/editor/parse-address";
import { hostIdOf } from "@/lib/deep-links";
import { appHostLink, parseHostLink, webHostLink } from "@/types/host-link";
import { fuzz, hostile } from "../../../../backend/tests/fuzz/harness";

const words = [
  "#",
  "&",
  "=",
  "%",
  "+",
  "@",
  ":",
  "[",
  "]",
  "v=1",
  "&tag=",
  "&port=65536",
  "%00",
  "\u202e",
  "#add-host&",
  "ssh ",
  "-p",
  "-l",
  "ssh://",
];

fuzz({
  name: "host-link",
  input: hostile(
    [
      "termix://add-host#v=1&name=web&address=10.0.0.1&port=22&protocol=ssh&user=root&tag=a&tag=b",
      "https://termix.example/base/#add-host&v=1&address=%5B2001%3Adb8%3A%3A1%5D&protocol=rdp",
      "termix://host/12",
    ],
    { words },
  ),
  run(input) {
    const raw = input.toString("utf8");
    const id = hostIdOf(raw);
    assert(id === null || (Number.isSafeInteger(id) && id > 0));

    const link = parseHostLink(raw);
    if (!link) return;
    assert(link.address);
    assert(link.tags.length <= 20);
    // What it writes, it reads back the same.
    for (const written of [
      appHostLink(link),
      webHostLink("https://termix.example/base?x#y", link),
    ]) {
      if (written.length > 2000) continue;
      assert.deepStrictEqual(parseHostLink(written), link);
    }
  },
});

fuzz({
  name: "pasted-address",
  input: hostile(
    [
      "root@10.0.0.1:2222",
      "ssh -p 2222 -i key -o A=b ada@host.example",
      "ssh://ada@[2001:db8::1]:22/",
      "ssh -l ada -p22 host",
    ],
    { words },
  ),
  run(input) {
    const found = parsePastedAddress(input.toString("utf8"));
    if (!found) return;
    assert(found.ip && !/\s/.test(found.ip));
    if (found.port !== undefined) {
      assert(found.port > 0 && found.port < 65536);
    }
  },
});
