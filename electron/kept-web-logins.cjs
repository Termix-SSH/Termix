// Logins of embedded web pages kept on disk between starts, when the user
// turns "Keep logins of web pages after restart" on (#1972).
//
// A kept login lives in a persistent session whose name is a hash of a
// secret, so no other code can work the name out. The secret is sealed with
// the OS's protected storage (safeStorage) and stored here with the names of
// every session made from it. Without protected storage nothing is kept.
// Clearing wipes those sessions and starts a new secret, so a session that
// failed to clear is never used again either.

const { randomBytes } = require("node:crypto");

const STATE_FILE = "web-logins.json";

/**
 * @param {{
 *   fs: Pick<typeof import("fs"), "readFileSync" | "writeFileSync" | "mkdirSync" | "renameSync" | "rmSync">,
 *   path: Pick<typeof import("path"), "join">,
 *   dir: string,
 *   safeStorage: Pick<import("electron").SafeStorage, "isEncryptionAvailable" | "encryptString" | "decryptString">,
 *   session: Pick<typeof import("electron").session, "fromPartition">,
 *   log?: import("./types").Log,
 * }} deps
 */
function createKeptWebLogins({
  fs,
  path,
  dir,
  safeStorage,
  session,
  log = () => {},
}) {
  const file = path.join(dir, STATE_FILE);
  /** @type {string | null} */
  let cachedSecret = null;

  function available() {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  /** @returns {{ key: string | null, partitions: string[] }} */
  function read() {
    try {
      const state = JSON.parse(fs.readFileSync(file, "utf8"));
      return {
        key: typeof state.key === "string" ? state.key : null,
        partitions: Array.isArray(state.partitions)
          ? state.partitions.filter(
              /** @param {unknown} name */ (name) => typeof name === "string",
            )
          : [],
      };
    } catch {
      return { key: null, partitions: [] };
    }
  }

  /** @param {{ key: string | null, partitions: string[] }} state */
  function write(state) {
    fs.mkdirSync(dir, { recursive: true });
    const temporary = `${file}.${process.pid}-${Date.now()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
      fs.renameSync(temporary, file);
    } catch (error) {
      fs.rmSync(temporary, { force: true });
      throw error;
    }
  }

  /** @param {string} secret */
  function seal(secret) {
    return safeStorage.encryptString(secret).toString("base64");
  }

  /** The secret kept logins are named from, or null when none can be kept. */
  function secret() {
    if (cachedSecret) return cachedSecret;
    if (!available()) return null;
    const state = read();
    if (state.key) {
      try {
        cachedSecret = safeStorage.decryptString(
          Buffer.from(state.key, "base64"),
        );
        return cachedSecret;
      } catch (error) {
        log(`[web-logins] could not unseal the secret: ${error}`);
      }
    }
    const fresh = randomBytes(32).toString("hex");
    try {
      // A secret that can't be unsealed leaves its sessions behind for good,
      // so they go on the list to clear.
      write({ key: seal(fresh), partitions: state.partitions });
    } catch (error) {
      log(`[web-logins] could not save the secret: ${error}`);
      return null;
    }
    cachedSecret = fresh;
    return cachedSecret;
  }

  /**
   * Notes a session made from the secret, so clearing finds it.
   * @param {string} partition
   */
  function remember(partition) {
    const state = read();
    if (state.partitions.includes(partition)) return;
    try {
      write({ ...state, partitions: [...state.partitions, partition] });
    } catch (error) {
      log(`[web-logins] could not note a session: ${error}`);
    }
  }

  /**
   * Wipes every kept login and starts a new secret. Resolves with what went
   * wrong: cleared false when a session could not be wiped, saved false when
   * the new state could not be written.
   * @returns {Promise<import("./types").ClearResult>}
   */
  async function clear() {
    const state = read();
    // Never kept anything: no file to write and no keyring to wake.
    if (!state.key && state.partitions.length === 0) {
      cachedSecret = null;
      return { cleared: true, saved: true };
    }
    const results = await Promise.all(
      state.partitions.map(async (name) => {
        try {
          const kept = session.fromPartition(name);
          await kept.clearStorageData();
          await kept.clearCache();
          await kept.clearAuthCache();
          await kept.closeAllConnections();
          return null;
        } catch (error) {
          log(`[web-logins] could not clear ${name}: ${error}`);
          return name;
        }
      }),
    );
    const left = results.filter((name) => name !== null);
    cachedSecret = null;
    let saved = true;
    try {
      if (available()) {
        write({ key: seal(randomBytes(32).toString("hex")), partitions: left });
      } else {
        write({ key: null, partitions: left });
      }
    } catch (error) {
      saved = false;
      log(`[web-logins] could not save after clearing: ${error}`);
    }
    return { cleared: left.length === 0, saved };
  }

  return { available, secret, remember, clear };
}

module.exports = { createKeptWebLogins, STATE_FILE };
