/**
 * Fuzzing for the code that reads bytes from strangers. Each target gets mutated
 * copies of good samples, random bytes and whatever its own maker builds, and
 * every input must end in a result or one of our own errors, in time and without
 * piling up memory.
 *
 * In the normal test run it is a few hundred inputs with a fixed seed. With
 * FUZZ_MINUTES set (fuzz.yml) each test file runs that long on random seeds.
 * Inputs that broke something go in findings/<target>/ and always run.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import v8 from "node:v8";
import vm from "node:vm";
import { Worker } from "node:worker_threads";
import * as fc from "fast-check";
import { it, vi } from "vitest";

const MINUTES = Number(process.env.FUZZ_MINUTES) || 0;
const OUT = process.env.FUZZ_OUT || path.join(os.tmpdir(), "termix-fuzz");
const FINDINGS = path.resolve("src/backend/tests/fuzz/findings");
/** A synchronous loop can only be caught from another thread. */
const HANG_MS = 30_000;
const WATCH_BYTES = 4 * 1024 * 1024;

export interface FuzzTarget {
  /** Also the name of its findings folder. */
  name: string;
  input: fc.Arbitrary<Buffer>;
  /** Throws on a broken invariant; anything our own code rejects is fine. */
  run(input: Buffer): unknown;
  /** Error classes of ours besides a plain Error. */
  errors?: string[];
  /** Time one input may take. */
  limitMs?: number;
  /** Memory the process may grow by and keep. */
  memoryMb?: number;
  /** Inputs in the normal test run. */
  runs?: number;
}

const targets: string[] = [];

const WATCHDOG = `
const { workerData } = require("node:worker_threads");
const fs = require("node:fs");
const head = new Int32Array(workerData.shared, 0, 3);
const data = new Uint8Array(workerData.shared, 12);
let last = -1;
let since = Date.now();
setInterval(() => {
  const seq = Atomics.load(head, 0);
  if (seq !== last || !Atomics.load(head, 1)) {
    last = seq;
    since = Date.now();
    return;
  }
  if (Date.now() - since < workerData.limit) return;
  fs.mkdirSync(workerData.dir, { recursive: true });
  fs.writeFileSync(workerData.dir + "/hang.bin", data.slice(0, Atomics.load(head, 2)));
  fs.appendFileSync(workerData.summary, JSON.stringify({ name: workerData.name, ok: false, hang: true }) + "\\n");
  fs.writeSync(2, "fuzz " + workerData.name + " hung on one input, saved in " + workerData.dir + "\\n");
  process.kill(process.pid, "SIGKILL");
}, 500);
`;

function watchdog(name: string) {
  const shared = new SharedArrayBuffer(12 + WATCH_BYTES);
  const head = new Int32Array(shared, 0, 3);
  const data = new Uint8Array(shared, 12);
  const worker = new Worker(WATCHDOG, {
    eval: true,
    workerData: {
      shared,
      name,
      limit: HANG_MS,
      dir: path.join(OUT, name),
      summary: path.join(OUT, "summary.jsonl"),
    },
  });
  worker.unref();
  return {
    arm(input: Buffer) {
      const length = Math.min(input.length, WATCH_BYTES);
      data.set(input.subarray(0, length));
      Atomics.store(head, 2, length);
      Atomics.add(head, 0, 1);
      Atomics.store(head, 1, 1);
    },
    disarm: () => Atomics.store(head, 1, 0),
    stop: () => worker.terminate(),
  };
}

v8.setFlagsFromString("--expose-gc");
const collect = vm.runInNewContext("gc") as () => void;

function held(): number {
  const { heapUsed, arrayBuffers } = process.memoryUsage();
  return heapUsed + arrayBuffers;
}

function isOurs(error: unknown, names: string[]): boolean {
  if (typeof error !== "object" || error === null) return false;
  const kind = error.constructor?.name ?? "";
  if (names.includes(kind)) return true;
  // Node's own failures (out of range reads and the like) carry a code.
  return kind === "Error" && !("code" in error);
}

async function within(work: unknown, limitMs: number): Promise<void> {
  if (!(work instanceof Promise)) return;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new TooSlow(`did not finish in ${limitMs} ms`)),
          limitMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const BATCH = 50_000;

class TooSlow extends Error {}
class TooBig extends Error {}

function save(name: string, input: Buffer, note: string): string {
  const dir = path.join(OUT, name);
  fs.mkdirSync(dir, { recursive: true });
  const id = crypto.createHash("sha256").update(input).digest("hex");
  const file = path.join(dir, `${id.slice(0, 16)}.bin`);
  fs.writeFileSync(file, input);
  fs.writeFileSync(`${file}.txt`, note);
  return file;
}

function saved(name: string): [string, Buffer][] {
  const dir = path.join(FINDINGS, name);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .sort()
    .map((file) => [file, fs.readFileSync(path.join(dir, file))]);
}

function record(line: Record<string, unknown>): void {
  fs.mkdirSync(OUT, { recursive: true });
  fs.appendFileSync(
    path.join(OUT, "summary.jsonl"),
    `${JSON.stringify(line)}\n`,
  );
}

/** Registers one target as a test. Call it at the top level of a test file. */
export function fuzz(target: FuzzTarget): void {
  targets.push(target.name);
  const limitMs = target.limitMs ?? 2000;
  const memory = (target.memoryMb ?? 256) * 1024 * 1024;
  const timeout = MINUTES ? MINUTES * 60_000 + 300_000 : 120_000;

  it(`fuzz: ${target.name}`, { timeout }, async () => {
    // Parsers that log what they reject would flood a long run.
    const quiet = (["log", "info", "warn", "error", "debug"] as const).map(
      (method) => vi.spyOn(console, method).mockImplementation(() => {}),
    );
    const watch = watchdog(target.name);
    collect();
    const base = held();

    const attempt = async (input: Buffer) => {
      // Lets timers and immediates the last input left behind run, or they
      // pile up as they never would in the app.
      await new Promise((resolve) => setImmediate(resolve));
      watch.arm(input);
      const started = performance.now();
      try {
        await within(target.run(input), limitMs);
      } catch (error) {
        if (!isOurs(error, target.errors ?? [])) throw error;
      } finally {
        watch.disarm();
        // The spies keep every argument they were given.
        for (const spy of quiet) spy.mockClear();
      }
      const took = performance.now() - started;
      if (took > limitMs) throw new TooSlow(`took ${Math.round(took)} ms`);
      if (held() - base > memory) {
        collect();
        const grown = held() - base;
        if (grown > memory)
          throw new TooBig(`kept ${Math.round(grown / 1024 / 1024)} MB`);
      }
    };

    // A busy machine can stall one run, so a slow input has to be slow twice.
    const once = (input: Buffer) =>
      attempt(input).catch((error) => {
        if (!(error instanceof TooSlow)) throw error;
        return attempt(input);
      });

    try {
      for (const [file, input] of saved(target.name)) {
        await once(input).catch((error: Error) => {
          const what = error?.stack ?? String(error);
          throw new Error(`saved finding ${file}: ${what}`);
        });
      }

      const seconds = (MINUTES * 60) / targets.length;
      const seed = process.env.FUZZ_SEED
        ? Number(process.env.FUZZ_SEED)
        : MINUTES
          ? crypto.randomInt(2 ** 31)
          : 1;
      const started = Date.now();
      const end = started + seconds * 1000;
      let details: fc.RunDetails<[Buffer]> | undefined;
      let runs = 0;
      let batchSeed = seed;
      let broke = false;
      // fast-check holds on to every run until it returns, which the memory
      // check would blame on the parser, so a long run goes in batches.
      for (let batch = 0; ; batch++) {
        batchSeed = (seed + batch) | 0;
        await fc.assert(fc.asyncProperty(target.input, once), {
          seed: batchSeed,
          numRuns: MINUTES ? BATCH : (target.runs ?? 300),
          // Our own report: fast-check's would print the input.
          noDefaultPlugins: true,
          plugins: [
            () => ({
              onAllRunsComplete: (run: fc.RunDetails<[Buffer]>) => {
                details = run;
              },
            }),
            ...(MINUTES
              ? [fc.interruptAfterTimeLimit(Math.max(0, end - Date.now()))]
              : []),
          ],
        });
        runs += details!.numRuns;
        // A batch cut off before its first run is not a failure.
        broke = details!.failed && (!!details!.counterexample || !runs);
        if (broke || !MINUTES || Date.now() > end - 1000) break;
      }
      const result = details!;
      record({
        name: target.name,
        ok: !broke,
        runs,
        seconds: Math.round((Date.now() - started) / 1000),
        seed: broke ? batchSeed : seed,
      });
      if (broke) {
        const error = result.errorInstance as Error;
        const input = result.counterexample?.[0] ?? Buffer.alloc(0);
        const what = error?.stack ?? `threw ${typeof error}: ${String(error)}`;
        const note = `seed ${batchSeed} path ${result.counterexamplePath}\n${what}`;
        const file = save(target.name, input, note);
        throw new Error(
          `${target.name} broke, input saved in ${file}. Copy it to ` +
            `src/backend/tests/fuzz/findings/${target.name}/ and fix it.\n${note}`,
        );
      }
    } finally {
      await watch.stop();
      for (const spy of quiet) spy.mockRestore();
    }
  });
}

interface Change {
  kind: number;
  at: number;
  size: number;
  bytes: Uint8Array;
  number: number;
}

const change: fc.Arbitrary<Change> = fc.record({
  kind: fc.nat({ max: 8 }),
  at: fc.nat({ max: 0xffffff }),
  size: fc.nat({ max: 0xffff }),
  bytes: fc.uint8Array({ minLength: 1, maxLength: 12 }),
  number: fc.oneof(
    fc.constantFrom(0, 1, 0x7f, 0x80, 0xff, 0x7fff, 0xffff),
    fc.constantFrom(0x10000, 0x00ffffff, 0x7fffffff, 0x80000000, 0xffffffff),
    fc.nat({ max: 0xffffff }),
  ),
});

const MAX_BYTES = 256 * 1024;

function apply(
  input: Buffer,
  { kind, at, size, bytes, number }: Change,
  other: Buffer,
  words: Buffer[],
): Buffer {
  const pos = input.length ? at % (input.length + 1) : 0;
  const length = 1 + (size % Math.max(1, Math.min(input.length, 64)));
  const head = input.subarray(0, pos);
  const tail = input.subarray(pos);
  const insert = words.length ? words[size % words.length] : Buffer.from(bytes);
  switch (kind) {
    case 0: {
      const out = Buffer.from(input);
      if (out.length) out[pos % out.length] ^= 1 << (size % 8);
      return out;
    }
    case 1: {
      // A length or count field: overwrite 1, 2 or 4 bytes, either way round.
      const out = Buffer.from(input);
      const width = [1, 2, 4][size % 3];
      if (out.length < width) return out;
      const where = pos % (out.length - width + 1);
      const value = number % 2 ** (width * 8);
      if (size & 4) out.writeUIntBE(value, where, width);
      else out.writeUIntLE(value, where, width);
      return out;
    }
    case 2:
      return Buffer.concat([head, tail.subarray(length)]);
    case 3:
      return Buffer.concat([head, tail.subarray(0, length), tail]);
    case 4:
      return Buffer.concat([head, Buffer.from(bytes), tail]);
    case 5:
      return Buffer.from(head);
    case 6:
      return Buffer.concat([head, other.subarray(size % (other.length + 1))]);
    case 7:
      return Buffer.concat([head, insert, tail]);
    default: {
      // The same piece many times over, for deep nesting and long lists.
      const piece = words.length ? insert : tail.subarray(0, length);
      if (!piece.length) return input;
      const times = Math.min(
        1 + (number % 4096),
        Math.floor(MAX_BYTES / piece.length),
      );
      return Buffer.concat([head, ...Array<Buffer>(times).fill(piece), tail]);
    }
  }
}

export interface HostileOptions {
  /** Words of the format, slipped into mutated samples. */
  words?: (string | Buffer)[];
  /** Well formed but odd inputs built from the grammar; they get mutated too. */
  make?: fc.Arbitrary<Buffer>;
}

/** Mutated samples, random bytes and the target's own maker. */
export function hostile(
  samples: (Buffer | string)[],
  options: HostileOptions = {},
): fc.Arbitrary<Buffer> {
  const good = samples.map((s) => Buffer.from(s));
  const words = (options.words ?? []).map((w) => Buffer.from(w));
  const base = fc.constantFrom(...good);
  const mutate = (from: fc.Arbitrary<Buffer>) =>
    fc
      .tuple(from, base, fc.array(change, { minLength: 1, maxLength: 8 }))
      .map(([input, other, changes]) =>
        changes
          .reduce((out, c) => apply(out, c, other, words), input)
          .subarray(0, MAX_BYTES),
      );
  const random = fc
    .uint8Array({ maxLength: 600, size: "max" })
    .map((bytes) => Buffer.from(bytes));
  return fc.oneof(
    { weight: 12, arbitrary: mutate(base) },
    { weight: 2, arbitrary: random },
    { weight: 1, arbitrary: base },
    ...(options.make
      ? [
          { weight: 6, arbitrary: options.make },
          { weight: 4, arbitrary: mutate(options.make) },
        ]
      : []),
  );
}
