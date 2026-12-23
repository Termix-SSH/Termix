/**
 * Every account password goes through here. New hashes are argon2id with the
 * OWASP settings for small servers. Hashes from before 27.1 are bcrypt: they
 * still work and are replaced at the next login.
 */
import crypto from "node:crypto";
import type { Response } from "express";
import { Worker } from "node:worker_threads";
import { ConcurrentLimiter } from "../utils/limiter.js";
import { runSlowPasswordJob, type SlowPasswordJob } from "./password-slow.js";

const MEMORY_KIB = 19 * 1024;
const PASSES = 2;
const LANES = 1;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

/** Each hash holds 19 MB, so a flood of logins waits instead of piling up. */
const MAX_AT_ONCE = 2;
const MAX_WAITING = 100;

const BUSY = "The server is busy. Try again in a moment.";

/** The server has too many password checks waiting. Try again soon. */
export class PasswordBusyError extends Error {
  constructor() {
    super(BUSY);
  }
}

/** Answers 503 when the hashing queue was full. False for any other error. */
export function answerIfBusy(res: Response, error: unknown): boolean {
  if (!(error instanceof PasswordBusyError)) return false;
  res.status(503).json({ error: BUSY, code: "SERVER_BUSY" });
  return true;
}

const turns = new ConcurrentLimiter(MAX_AT_ONCE);

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (turns.pendingCount >= MAX_WAITING) throw new PasswordBusyError();
  return turns.run(work);
}

/** Runs a job off the main thread, or here when no worker can start. */
function offThread(job: SlowPasswordJob): Promise<boolean | Uint8Array> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const runHere = () => {
      if (settled) return;
      settled = true;
      runSlowPasswordJob(job).then(resolve, reject);
    };
    let worker: Worker;
    try {
      worker = new Worker(new URL("./password-worker.js", import.meta.url), {
        workerData: job,
      });
    } catch {
      runHere();
      return;
    }
    worker.once("message", (answer: boolean | Uint8Array) => {
      settled = true;
      resolve(answer);
    });
    worker.once("error", runHere);
    worker.once("exit", runHere);
  });
}

export interface Argon2Settings {
  memory: number;
  passes: number;
  parallelism: number;
  salt: Buffer;
  length: number;
}

// Electron is built without argon2 in its crypto library.
let nativeArgon2 = typeof crypto.argon2 === "function";

async function argon2id(
  password: string,
  settings: Argon2Settings,
): Promise<Buffer> {
  const { memory, passes, parallelism, salt, length } = settings;
  if (nativeArgon2) {
    try {
      return await new Promise<Buffer>((resolve, reject) =>
        crypto.argon2(
          "argon2id",
          {
            message: Buffer.from(password, "utf8"),
            nonce: salt,
            memory,
            passes,
            parallelism,
            tagLength: length,
          },
          (error, key) => (error ? reject(error) : resolve(key)),
        ),
      );
    } catch {
      nativeArgon2 = false;
    }
  }
  const answer = await offThread({
    kind: "argon2id",
    password,
    salt,
    memory,
    passes,
    parallelism,
    length,
  });
  return Buffer.from(answer as Uint8Array);
}

/** Turns a passphrase into an encryption key, for files like a server backup. */
export function passphraseKey(
  passphrase: string,
  settings: Argon2Settings,
): Promise<Buffer> {
  return inTurn(() => argon2id(passphrase, settings));
}

/** Test seam: use the slower path Electron and older Node take. */
export function setNativeArgon2ForTests(on: boolean): void {
  nativeArgon2 = on;
}

const unpadded = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");

function encode(salt: Buffer, hash: Buffer): string {
  return `$argon2id$v=19$m=${MEMORY_KIB},t=${PASSES},p=${LANES}$${unpadded(salt)}$${unpadded(hash)}`;
}

function parse(stored: string): (Argon2Settings & { hash: Buffer }) | null {
  const match =
    /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([\w+/]+)\$([\w+/]+)$/.exec(
      stored,
    );
  if (!match) return null;
  const hash = Buffer.from(match[5], "base64");
  return {
    memory: Number(match[1]),
    passes: Number(match[2]),
    parallelism: Number(match[3]),
    salt: Buffer.from(match[4], "base64"),
    length: hash.length,
    hash,
  };
}

const isBcrypt = (stored: string) => /^\$2[abxy]?\$/.test(stored);

// Matches nothing. Checked when there is no hash, so that takes as long.
const NO_MATCH = encode(
  crypto.randomBytes(SALT_BYTES),
  crypto.randomBytes(HASH_BYTES),
);

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_BYTES);
  const hash = await inTurn(() =>
    argon2id(password, {
      memory: MEMORY_KIB,
      passes: PASSES,
      parallelism: LANES,
      salt,
      length: HASH_BYTES,
    }),
  );
  return encode(salt, hash);
}

/**
 * Checks a password against a stored hash of any kind Termix ever wrote.
 * With no hash (an unknown user, a single sign-on account) it does the same
 * work and says no.
 */
export async function verifyPassword(
  password: string,
  stored: string | null | undefined,
): Promise<boolean> {
  if (stored && isBcrypt(stored)) {
    return inTurn(
      async () =>
        (await offThread({ kind: "bcrypt", password, stored })) === true,
    );
  }
  const wanted = parse(stored ?? "") ?? parse(NO_MATCH)!;
  const actual = await inTurn(() => argon2id(password, wanted));
  return crypto.timingSafeEqual(actual, wanted.hash);
}

/** Whether a hash that just matched should be written again. */
export function needsRehash(stored: string): boolean {
  const { memory, passes, parallelism } = parse(stored) ?? {};
  return memory !== MEMORY_KIB || passes !== PASSES || parallelism !== LANES;
}
