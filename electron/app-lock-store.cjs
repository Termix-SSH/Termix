// What the app lock keeps on disk: the PIN's hash, the choices and the wrong
// tries, sealed with the system's protected storage where there is one.

const crypto = require("crypto");
const fs = require("fs");
const { errorCode } = require("./error-text.cjs");

// The same argon2id settings as account passwords (src/backend/auth).
const MEMORY_KIB = 19 * 1024;
const PASSES = 2;
const LANES = 1;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

const PIN_MIN = 4;
const PIN_MAX = 64;

/** Minutes without input before the app locks. 0 is never. */
const DELAYS = [0, 1, 5, 15, 30, 60];

const FREE_TRIES = 5;
const WAITS_MS = [30, 60, 300, 900, 3600].map((seconds) => seconds * 1000);

/**
 * How long to wait after this many wrong tries in a row.
 * @param {number} fails
 */
function waitAfter(fails) {
  if (fails < FREE_TRIES) return 0;
  return WAITS_MS[Math.min(fails - FREE_TRIES, WAITS_MS.length - 1)];
}

/** @param {unknown} pin */
function isPin(pin) {
  return (
    typeof pin === "string" && pin.length >= PIN_MIN && pin.length <= PIN_MAX
  );
}

/**
 * @param {string} pin
 * @param {Uint8Array} salt
 */
async function derive(pin, salt) {
  // Electron's own crypto has no argon2.
  const { argon2id } = require("hash-wasm");
  return Buffer.from(
    await argon2id({
      password: pin,
      salt,
      memorySize: MEMORY_KIB,
      iterations: PASSES,
      parallelism: LANES,
      hashLength: HASH_BYTES,
      outputType: "binary",
    }),
  );
}

/** @param {string} pin */
async function hashPin(pin) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const hash = await derive(pin, salt);
  return { salt: salt.toString("base64"), hash: hash.toString("base64") };
}

/**
 * @param {string} pin
 * @param {import("./types").PinHash} stored
 */
async function pinMatches(pin, stored) {
  const hash = await derive(pin, Buffer.from(stored.salt, "base64"));
  const expected = Buffer.from(stored.hash, "base64");
  return (
    hash.length === expected.length && crypto.timingSafeEqual(hash, expected)
  );
}

/** @param {any} value */
function readRecord(value) {
  if (
    typeof value?.pin?.salt !== "string" ||
    typeof value.pin.hash !== "string" ||
    Buffer.from(value.pin.hash, "base64").length !== HASH_BYTES
  ) {
    throw new Error("The app lock's file is damaged");
  }
  /** @type {import("./types").AppLockRecord} */
  const record = {
    pin: { salt: value.pin.salt, hash: value.pin.hash },
    delay: DELAYS.includes(value.delay) ? value.delay : 5,
    onSleep: value.onSleep !== false,
    biometrics: value.biometrics === true,
    helloKey: value.helloKey ?? null,
    fails: Number.isInteger(value.fails) ? Math.max(0, value.fails) : 0,
    waitUntil: Number.isFinite(value.waitUntil) ? value.waitUntil : 0,
    look: value.look ?? null,
  };
  return record;
}

/**
 * @param {{
 *   file: string,
 *   safeStorage: Pick<import("electron").SafeStorage, "isEncryptionAvailable" | "encryptString" | "decryptString">,
 * }} deps
 */
function createAppLockStore({ file, safeStorage }) {
  return {
    /**
     * Null when the lock is off. Throws when it is on but can't be read, so
     * the app stays locked instead of opening.
     */
    load() {
      let text;
      try {
        text = fs.readFileSync(file, "utf8");
      } catch (error) {
        if (errorCode(error) === "ENOENT") return null;
        throw error;
      }
      const saved = JSON.parse(text);
      return readRecord(
        saved.sealed === true
          ? JSON.parse(
              safeStorage.decryptString(Buffer.from(saved.data, "base64")),
            )
          : saved.data,
      );
    },

    /** @param {import("./types").AppLockRecord} record */
    save(record) {
      const sealed = safeStorage.isEncryptionAvailable();
      const data = sealed
        ? safeStorage.encryptString(JSON.stringify(record)).toString("base64")
        : record;
      const next = `${file}.tmp`;
      fs.writeFileSync(next, JSON.stringify({ sealed, data }), { mode: 0o600 });
      fs.renameSync(next, file);
    },

    remove() {
      fs.rmSync(file, { force: true });
    },
  };
}

module.exports = {
  DELAYS,
  PIN_MAX,
  PIN_MIN,
  createAppLockStore,
  hashPin,
  isPin,
  pinMatches,
  waitAfter,
};
