/**
 * What an FTP server sends: folder listings in three styles and the replies on
 * the control connection. basic-ftp splits them, the rows become ours.
 */
import assert from "node:assert";
import { parseControlResponse } from "basic-ftp/dist/parseControlResponse.js";
import { parseList } from "basic-ftp/dist/parseList.js";
import {
  toItem,
  withoutBadDates,
} from "../../../features/file-manager/remote-fs/ftp.js";
import { expect, it } from "vitest";
import { fuzz, hostile } from "../../fuzz/harness.js";

const listings = [
  "total 8\r\ndrwxr-xr-x    2 1000     1000         4096 Jan 05 10:15 photos\r\n" +
    "-rw-r--r--    1 ftp      ftp           120 Dec 31  2025 notes.txt\r\n" +
    "lrwxrwxrwx    1 0        0              11 Mar 01 23:59 now -> /srv/files\r\n",
  "12-24-26  10:15AM       <DIR>          photos\r\n" +
    "12-31-25  11:59PM                  120 notes.txt\r\n",
  "type=dir;modify=20261224101500;perm=el;UNIX.mode=0755; photos\r\n" +
    "type=file;size=120;modify=20251231235900.123;UNIX.owner=1000; notes.txt\r\n" +
    "type=OS.unix=slink:/srv/files;modify=20260301000000; now\r\n",
];

fuzz({
  name: "ftp-listing",
  input: hostile(listings, {
    words: [
      "\r\n",
      "modify=",
      "size=",
      "type=",
      ";",
      " -> ",
      "99999999999999",
      "Feb 30 99:99",
      "<DIR>",
    ],
  }),
  runs: 400,
  run(input) {
    const listing = withoutBadDates(input.toString("utf8"));
    for (const info of parseList(listing)) {
      const item = toItem(info, "/home");
      assert.strictEqual(typeof item.name, "string");
      assert.strictEqual(typeof item.modified, "string");
    }
  },
});

fuzz({
  name: "ftp-replies",
  input: hostile(
    [
      "220 Welcome\r\n",
      "230-Hello\r\n there\r\n230 Logged in\r\n",
      '257 "/home/a ""b""" is the current directory\r\n',
      "227 Entering Passive Mode (10,0,0,1,195,80)\r\n",
    ],
    { words: ["\r\n", "-", "220 ", "220-", '"'] },
  ),
  run(input) {
    parseControlResponse(input.toString("utf8"));
  },
});

it("leaves out a date it cannot read instead of losing the folder", () => {
  const listing =
    "type=file;size=1;modify=soon; a modify=x;\r\n" +
    "type=file;modify=20261224101500.x c\r\n" +
    "type=file;size=2;modify=20261224101500; b\r\n";
  const [a, c, b] = parseList(withoutBadDates(listing));
  expect(a.name).toBe("a modify=x;");
  expect(a.modifiedAt).toBeUndefined();
  expect(c.modifiedAt).toBeUndefined();
  expect(b.modifiedAt?.getUTCFullYear()).toBe(2026);
  // A lone "\r" is part of its line, so the date after it is a fact too.
  const joined = "type=file;modify=20261224101500\r/a; d";
  expect(parseList(withoutBadDates(joined))[0].modifiedAt).toBeUndefined();
});
