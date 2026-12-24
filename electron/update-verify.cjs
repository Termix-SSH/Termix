// Checks a desktop update against the release's signed checksum file before
// anything is installed. SHA256SUMS carries two signatures and both must
// hold: Sigstore, keyless from core's own release workflow, and the release
// key the offline Termix root certified (trust-chain.cjs). A swapped release
// file, a release made anywhere else or a revoked release key is refused.

const crypto = require("crypto");
const path = require("path");
const trustChain = require("./trust-chain.cjs");

const SUMS_FILE = "SHA256SUMS";
const SUMS_BUNDLE = "SHA256SUMS.sigstore.json";
const SUMS_CHAIN = "SHA256SUMS.sig";
const REVOCATIONS_URL =
  "https://raw.githubusercontent.com/Termix-SSH/Termix-Registry/main/trust/official/revocations.json";

// Who may sign: core's release workflow, run from a branch or tag.
const SIGNER_ISSUER = "https://token.actions.githubusercontent.com";
const SIGNER_IDENTITY =
  /^https:\/\/github\.com\/Termix-SSH\/Termix\/\.github\/workflows\/release\.yml@refs\/(heads|tags)\/[A-Za-z0-9._\/-]+$/;

/**
 * @typedef {typeof import("./trust-chain.cjs").ROOT_KEYS} Roots
 * @typedef {(bundleJson: any, data: Buffer) => Promise<unknown>} VerifyBundle
 */

class UpdateVerifyError extends Error {
  /**
   * @param {"unsigned" | "signature" | "mismatch"} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = "UpdateVerifyError";
    // unsigned: the release has no signed checksums (older releases)
    // signature: the signature or its signer is wrong
    // mismatch: a file does not match its checksum
    this.code = code;
  }
}

/** @param {Buffer} data */
function sha256(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

/**
 * @param {string} file
 * @param {Pick<typeof import("fs"), "createReadStream">} fs
 */
async function sha256File(file, fs) {
  const hash = crypto.createHash("sha256");
  await new Promise((resolve, reject) => {
    fs.createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", resolve);
  });
  return hash.digest("hex");
}

/**
 * name -> sha256 hex, from `sha256sum` output. Refuses anything odd.
 * @param {unknown} text
 * @returns {Map<string, string>}
 */
function parseSums(text) {
  const sums = new Map();
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line);
    if (!match) throw new UpdateVerifyError("signature", "Bad checksum line");
    const [, hex, name] = match;
    if (name.includes("/") || name.includes("\\") || sums.has(name)) {
      throw new UpdateVerifyError("signature", "Bad checksum name");
    }
    sums.set(name, hex);
  }
  if (sums.size === 0) throw new UpdateVerifyError("signature", "No checksums");
  return sums;
}

/**
 * @param {Map<string, string>} sums
 * @param {string} name
 * @param {string} actual
 */
function expect(sums, name, actual) {
  const wanted = sums.get(name);
  if (!wanted) {
    throw new UpdateVerifyError("mismatch", `${name} is not in the checksums`);
  }
  if (wanted !== actual) {
    throw new UpdateVerifyError(
      "mismatch",
      `${name} does not match its checksum`,
    );
  }
}

/**
 * Checks the Sigstore bundle against the checksum file with the public
 * Sigstore trust root, kept fresh through TUF in cachePath.
 * @param {{
 *   cachePath?: string,
 *   identity?: RegExp | string,
 *   issuer?: string,
 *   load?: typeof loadSigstore,
 *   removeCache?: (dir: string) => void,
 *   log?: import("./types").Log,
 * }} options
 * @returns {VerifyBundle}
 */
function sigstoreBundleVerifier({
  cachePath,
  identity = SIGNER_IDENTITY,
  issuer = SIGNER_ISSUER,
  load = loadSigstore,
  removeCache = (dir) =>
    require("fs").rmSync(dir, { recursive: true, force: true }),
  log = () => {},
}) {
  let cacheCleared = false;
  /** @type {VerifyBundle} */
  const check = async (bundleJson, data) => {
    const {
      getTrustedRoot,
      bundleFromJSON,
      Verifier,
      toSignedEntity,
      toTrustMaterial,
    } = load();
    const trustedRoot = await getTrustedRoot({ cachePath });
    const verifier = new Verifier(toTrustMaterial(trustedRoot), {
      tlogThreshold: 1,
      ctlogThreshold: 1,
    });
    return verifier.verify(toSignedEntity(bundleFromJSON(bundleJson), data), {
      subjectAlternativeName: identity,
      extensions: { issuer },
    });
  };
  return async (bundleJson, data) => {
    try {
      return await check(bundleJson, data);
    } catch (error) {
      // A trust root cached by an older app can be stale enough that good
      // bundles fail ("inclusion promise could not be verified"). Fetch it
      // fresh once and check again before calling the signature bad.
      if (cacheCleared || !cachePath) throw error;
      cacheCleared = true;
      log(
        "[updater] signature check failed, refreshing the Sigstore trust root:",
        error?.message || String(error),
      );
      removeCache(cachePath);
      return check(bundleJson, data);
    }
  };
}

function loadSigstore() {
  const { getTrustedRoot } = require("@sigstore/tuf");
  const { bundleFromJSON } = require("@sigstore/bundle");
  const {
    Verifier,
    toSignedEntity,
    toTrustMaterial,
  } = require("@sigstore/verify");
  return {
    getTrustedRoot,
    bundleFromJSON,
    Verifier,
    toSignedEntity,
    toTrustMaterial,
  };
}

/**
 * Checks SHA256SUMS.sig: a release key certificate from the official root,
 * in date, for releases, with the key not on the root signed revocation
 * list. A list that can't be fetched or checked counts as empty, so being
 * offline never blocks the check, only a revoked key does.
 * @param {Buffer} sumsData
 * @param {Buffer} chainData
 * @param {{
 *   fetchRevocations?: () => Promise<any>,
 *   roots: Roots,
 *   now?: number,
 *   log: import("./types").Log,
 * }} options
 */
async function verifyChain(
  sumsData,
  chainData,
  { fetchRevocations, roots, now, log },
) {
  let envelope;
  try {
    envelope = JSON.parse(chainData.toString("utf8"));
  } catch {
    throw new UpdateVerifyError(
      "signature",
      "The release key signature is not valid",
    );
  }
  /** @type {Set<string>} */
  let revokedKeys = new Set();
  try {
    const raw = fetchRevocations ? await fetchRevocations() : null;
    revokedKeys = (raw && trustChain.revokedKeysFrom(raw, roots)) || new Set();
  } catch (error) {
    log(
      "[updater] revocation list not checked:",
      error?.message || String(error),
    );
  }
  const result = trustChain.verifyEnvelopeFor(sumsData, envelope, {
    tier: "official",
    role: "releases",
    checkDates: true,
    now,
    revokedKeys,
    roots,
  });
  if (!result.ok) {
    log("[updater] release key check failed:", result.reason);
    throw new UpdateVerifyError(
      "signature",
      "The update's release key could not be checked",
    );
  }
  return result;
}

/**
 * fetchAsset(tag, name) gives a Buffer, or null when the release has no
 * such file. verifyBundle(bundleJson, data) throws unless the signature is
 * good and made by the release workflow. fetchRevocations() gives the
 * parsed official revocation list. roots and now are test seams.
 * @param {{
 *   fetchAsset: (tag: string, name: string) => Promise<Buffer | null>,
 *   verifyBundle: VerifyBundle,
 *   fetchRevocations?: () => Promise<any>,
 *   fs: Pick<typeof import("fs"), "createReadStream">,
 *   log?: import("./types").Log,
 *   roots?: Roots,
 *   now?: number | (() => number),
 * }} deps
 */
function createReleaseVerifier({
  fetchAsset,
  verifyBundle,
  fetchRevocations,
  fs,
  log = () => {},
  roots = trustChain.ROOT_KEYS,
  now,
}) {
  /** @param {{ tag: string, channelFile: string }} release */
  async function verifyRelease({ tag, channelFile }) {
    const [sumsData, bundleData, chainData] = await Promise.all([
      fetchAsset(tag, SUMS_FILE),
      fetchAsset(tag, SUMS_BUNDLE),
      fetchAsset(tag, SUMS_CHAIN),
    ]);
    if (!sumsData || !bundleData || !chainData) {
      throw new UpdateVerifyError("unsigned", `${tag} has no signed checksums`);
    }
    await verifyChain(sumsData, chainData, {
      fetchRevocations,
      roots,
      now: typeof now === "function" ? now() : now,
      log,
    });
    let bundleJson;
    try {
      bundleJson = JSON.parse(bundleData.toString("utf8"));
    } catch {
      throw new UpdateVerifyError(
        "signature",
        "The signature file is not valid",
      );
    }
    try {
      await verifyBundle(bundleJson, sumsData);
    } catch (error) {
      log("[updater] signature check failed:", error?.message || String(error));
      throw new UpdateVerifyError(
        "signature",
        "The update's signature could not be checked",
      );
    }
    const sums = parseSums(sumsData.toString("utf8"));
    const channel = await fetchAsset(tag, channelFile);
    if (!channel) {
      throw new UpdateVerifyError("mismatch", `${tag} has no ${channelFile}`);
    }
    expect(sums, channelFile, sha256(channel));
    return { tag, sums };
  }

  /**
   * The downloaded installer must match the checksum of one of the files
   * the (already checked) channel file names.
   * @param {{ sums: Map<string, string> } | null} verified
   * @param {{ downloadedFile?: string, files?: { url: string }[] }} download
   */
  async function verifyDownload(verified, { downloadedFile, files }) {
    if (!verified || !downloadedFile) {
      throw new UpdateVerifyError("mismatch", "Nothing to check");
    }
    const actual = await sha256File(downloadedFile, fs);
    const names = new Set(
      (Array.isArray(files) ? files : [])
        .map((file) => {
          try {
            return path.posix.basename(decodeURIComponent(String(file.url)));
          } catch {
            return null;
          }
        })
        .filter((name) => name !== null),
    );
    names.add(path.basename(downloadedFile));
    for (const name of names) {
      if (verified.sums.get(name) === actual) return name;
    }
    throw new UpdateVerifyError(
      "mismatch",
      "The downloaded update does not match the signed checksums",
    );
  }

  return { verifyRelease, verifyDownload };
}

module.exports = {
  REVOCATIONS_URL,
  SIGNER_IDENTITY,
  SIGNER_ISSUER,
  SUMS_BUNDLE,
  SUMS_CHAIN,
  SUMS_FILE,
  UpdateVerifyError,
  createReleaseVerifier,
  parseSums,
  sha256,
  sigstoreBundleVerifier,
};
