/**
 * Tar streams from a host's `docker cp`, which come from whatever is in the
 * container.
 */
import assert from "node:assert";
import { Readable, Writable } from "node:stream";
import {
  copyFileTo,
  readHead,
  readTree,
  tarHeader,
  TAR_END,
  tarPadding,
} from "../../../features/docker/files/tar.js";
import { fuzz, hostile } from "../../fuzz/harness.js";
import { tarOf } from "./tar-fixture.js";

const tree = tarOf([
  { path: "app/", type: "Directory" },
  { path: "app/a.txt", body: "hello" },
  { path: "app/sub/b", body: "x".repeat(600) },
  { path: "app/link", type: "SymbolicLink", linkpath: "/etc/passwd" },
  { path: "app/hard", type: "Link", linkpath: "app/a.txt" },
  { path: `app/${"long".repeat(40)}`, body: "" },
]);
const long = Buffer.concat([
  tarHeader({
    path: `${"ü".repeat(120)}.txt`,
    type: "File",
    size: 2,
    mode: 0o644,
    uid: 0,
    gid: 0,
  }),
  Buffer.from("hi"),
  tarPadding(2),
  TAR_END,
]);

/** A header's checksum, redone so a changed one is still read. */
function resum(data: Buffer): Buffer {
  const out = Buffer.from(data);
  for (let at = 0; at + 512 <= out.length; at += 512) {
    if (out.toString("latin1", at + 257, at + 262) !== "ustar") continue;
    out.fill(" ", at + 148, at + 156);
    let sum = 0;
    for (let i = at; i < at + 512; i++) sum += out[i];
    out.write(`${sum.toString(8).padStart(6, "0")}\0 `, at + 148, "latin1");
  }
  return out;
}

const input = hostile([tree, long, tarOf([{ path: "one", body: "1" }])], {
  words: [
    "../",
    "/",
    "\0",
    "ustar",
    "././@LongLink",
    "PaxHeader",
    "11 path=a\n",
    "20 size=99999999999\n",
    "77777777777",
    "x",
    "g",
    "L",
    "K",
    "1",
    "2",
    "5",
  ],
});

/** What node-tar says about a broken archive, or one of ours. */
const errors = ["UnsafeArchiveError", "ArchiveLimitError", "Error", "TarError"];
const sink = () =>
  new Writable({
    write: (_chunk, _encoding, done) => done(),
  });
const pieces = (data: Buffer) =>
  Readable.from([data.subarray(0, 700), data.subarray(700)]);

fuzz({
  name: "docker-tar",
  input,
  errors,
  async run(raw) {
    for (const data of [raw, resum(raw)]) {
      await readHead(pieces(data)).catch(ours);
      await copyFileTo(pieces(data), sink(), 1, 3).catch(ours);
      const found = await readTree(pieces(data), 1000).catch(ours);
      if (!found) continue;
      for (const [folder, names] of found) {
        assert(!folder.split("/").includes(".."));
        assert(!folder.startsWith("/"));
        for (const name of names.keys()) {
          assert(name && name !== ".." && !name.includes("/"));
        }
      }
    }
  },
});

function ours(error: Error & { tarCode?: string }): undefined {
  if (errors.includes(error.constructor.name) || error.tarCode) return;
  throw error;
}
