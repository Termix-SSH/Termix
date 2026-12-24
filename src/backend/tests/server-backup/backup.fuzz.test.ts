/**
 * Server backup files. An admin can be handed one by anybody, so nothing in it
 * may do more than be refused.
 */
import assert from "node:assert";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { buffer } from "node:stream/consumers";
import zlib from "node:zlib";
import * as fc from "fast-check";
import {
  endOfEntries,
  readEntries,
  writeEntry,
  type EntryHead,
} from "../../server-backup/container.js";
import { assertSafeDdl } from "../../server-backup/ddl-check.js";
import {
  newHeader,
  OpenStream,
  parseHeader,
  SealStream,
} from "../../server-backup/envelope.js";
import { checkBackup } from "../../server-backup/open-backup.js";
import { decodeRows, encodeRows } from "../../server-backup/rows.js";
import { fuzz, hostile } from "../fuzz/harness.js";

/** The key derivation is slow on purpose and is not what is tested here. */
const key = crypto.createHash("sha256").update("fuzz").digest();

const create =
  "CREATE TABLE `users` (`id` text PRIMARY KEY NOT NULL, `n` integer, `b` blob)";
const table: EntryHead = {
  type: "table",
  name: "users",
  columns: [
    { name: "id", type: "text" },
    { name: "n", type: "integer" },
    { name: "b", type: "blob" },
  ],
  create,
  after: ["CREATE INDEX `i` ON `users` (`n`)"],
  auto: null,
};

async function collect(source: AsyncIterable<Buffer>): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of source) parts.push(part);
  return Buffer.concat(parts);
}

async function container(): Promise<Buffer> {
  const parts: [EntryHead, Buffer[]][] = [
    [
      {
        type: "start",
        version: "27.1.0",
        dialect: "sqlite",
        flavor: "sqlite",
        createdAt: "2026-12-24T00:00:00.000Z",
        missingKeys: [],
        encryptionKeyId: "x",
      },
      [],
    ],
    [{ type: "settings" }, [Buffer.from(`ENCRYPTION_KEY=${"a".repeat(64)}\n`)]],
    [
      table,
      [
        Buffer.from(
          '["1",2,{"b":"aGk="}]\n["2",{"n":"9007199254740993"},null]\n',
        ),
      ],
    ],
    [
      { type: "file", path: "ssl/cert.pem", mode: 0o600, mtimeMs: 0 },
      [Buffer.from("hello")],
    ],
  ];
  return collect(
    (async function* () {
      const list: unknown[] = [];
      for (const [head, chunks] of parts) {
        const written = yield* writeEntry(head, chunks);
        if (head.type === "start") continue;
        const name = head.path ?? head.name ?? "settings";
        list.push({ type: head.type, name, ...written });
      }
      yield* writeEntry({ type: "manifest" }, [
        Buffer.from(JSON.stringify({ parts: list, skipped: [] })),
      ]);
      yield endOfEntries();
    })(),
  );
}

async function seal(plain: Buffer): Promise<Buffer> {
  const out = new SealStream(newHeader(), key);
  out.end(plain);
  return buffer(out);
}

const plain = await container();
const sealed = await seal(zlib.gzipSync(plain));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fuzz-backup-"));
const file = path.join(dir, "a.tmxbackup");

const words = [
  '"type":"table"',
  '"type":"file"',
  '"__proto__":{}',
  '"path":"../x"',
  '"auto":{"column":"n","next":1}',
  "); DROP TABLE users; --",
  " AS SELECT ",
  "'",
  "\\",
  "\x00\x00\x00\x00",
  "\xff\xff\xff\xff",
  "E",
  "Z",
  "\n",
];

fuzz({
  name: "backup-contents",
  input: hostile([plain], { words }),
  errors: ["BackupProblem"],
  runs: 200,
  async run(input) {
    fs.writeFileSync(file, await seal(zlib.gzipSync(input, { level: 1 })));
    await checkBackup(file, key, { maxBytes: 1024 * 1024 });
  },
});

fuzz({
  name: "backup-envelope",
  input: hostile([sealed]),
  errors: ["BackupProblem"],
  async run(input) {
    parseHeader(input);
    await pipeline(
      Readable.from([input.subarray(0, 100), input.subarray(100)]),
      new OpenStream(key),
      async (source) => {
        for await (const part of source) void part;
      },
    );
  },
});

/** JSON has no -0 and no infinity, and a small whole number is just one. */
function asWritten(value: unknown): unknown {
  if (typeof value === "bigint") {
    return Number.isSafeInteger(Number(value)) ? Number(value) : value;
  }
  if (typeof value !== "number") return value;
  return Number.isFinite(value) ? value || 0 : null;
}

fuzz({
  name: "backup-rows",
  input: hostile(
    [Buffer.from('["1",2,true,null,{"b":"aGk="},{"n":"-5"},1.5]\n')],
    { words: ['{"n":"', '"}', "[", "]", ",", "\n", "1e999", "null"] },
  ),
  errors: ["BackupProblem"],
  async run(input) {
    const rows = [];
    for await (const row of decodeRows(Readable.from([input]), 7)) {
      rows.push(row);
    }
    // What it writes, it reads back the same.
    const written = await collect(encodeRows(rows));
    const again = [];
    for await (const row of decodeRows(Readable.from([written]), 7)) {
      again.push(row);
    }
    assert.deepStrictEqual(
      again,
      rows.map((row) => row.map(asWritten)),
    );
  },
});

fuzz({
  name: "backup-container",
  input: fc
    .array(
      fc.record({
        type: fc.string(),
        body: fc.array(fc.uint8Array(), { maxLength: 4 }),
      }),
      { maxLength: 4 },
    )
    .map((entries) => Buffer.from(JSON.stringify(entries))),
  async run(input) {
    const entries = JSON.parse(input.toString("utf8")) as {
      type: string;
      body: Record<string, number>[];
    }[];
    const parts = entries.map((entry) => ({
      type: entry.type,
      body: entry.body.map((part) => Buffer.from(Object.values(part))),
    }));
    const written = await collect(
      (async function* () {
        for (const part of parts) {
          yield* writeEntry({ type: part.type }, part.body);
        }
        yield endOfEntries();
      })(),
    );
    const read = [];
    for await (const entry of readEntries(Readable.from([written]))) {
      read.push({ type: entry.head.type, body: await collect(entry.body) });
    }
    assert.deepStrictEqual(
      read,
      parts.map((p) => ({ type: p.type, body: Buffer.concat(p.body) })),
    );
  },
});

fuzz({
  name: "backup-ddl",
  input: hostile(
    [
      create,
      'CREATE UNIQUE INDEX "i" ON "users" USING btree ("n")',
      'ALTER TABLE "a" ADD CONSTRAINT "f" FOREIGN KEY ("x") REFERENCES "b"("id")',
      "CREATE TABLE t (a varchar(10) DEFAULT 'x') ENGINE=InnoDB",
    ],
    { words: ["'", '"', "`", "--", "/*", "(", ")", " ", "select", "a1.", ";"] },
  ),
  errors: ["BackupProblem"],
  run(input) {
    const text = input.toString("utf8");
    for (const dialect of ["sqlite", "postgres", "mysql"] as const) {
      for (const kind of ["table", "after"] as const) {
        try {
          assertSafeDdl(text, dialect, kind);
        } catch (error) {
          assert.strictEqual((error as Error).name, "BackupProblem");
        }
      }
    }
  },
});
