// Windows Hello for the app lock, through the WebAuthn that Chromium hands to
// Windows. The lock window only passes the answers on: the challenge is made
// here and the signature is checked here, so its page can't vouch for itself.

const crypto = require("crypto");

const HOST = "app-lock.termix.site";
const ORIGIN = `https://${HOST}`;
const RP_ID_HASH = crypto.createHash("sha256").update(HOST).digest();

const ES256 = -7;
const RS256 = -257;

const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;

/** @param {unknown} value */
function bytes(value) {
  if (typeof value !== "string" || value.length > 16384) {
    throw new Error("Bad Windows Hello answer");
  }
  return Buffer.from(value, "base64url");
}

/**
 * The parts every answer shares: made for this question, by this page, with
 * the person checked and not just present.
 * @param {any} answer
 * @param {"webauthn.create" | "webauthn.get"} type
 * @param {string} challenge
 */
function checkAnswer(answer, type, challenge) {
  const clientData = bytes(answer?.clientData);
  const client = JSON.parse(clientData.toString("utf8"));
  const authenticator = bytes(answer.authenticator);
  if (
    client.type !== type ||
    client.challenge !== challenge ||
    client.origin !== ORIGIN ||
    authenticator.length < 37 ||
    !authenticator.subarray(0, 32).equals(RP_ID_HASH) ||
    (authenticator[32] & FLAG_USER_PRESENT) === 0 ||
    (authenticator[32] & FLAG_USER_VERIFIED) === 0
  ) {
    throw new Error("Bad Windows Hello answer");
  }
  return { clientData, authenticator };
}

/** Only used once, and only for the question it was made for. */
function createHello() {
  /** @type {{ challenge: string, type: "webauthn.create" | "webauthn.get" } | null} */
  let asked = null;

  /** @param {"webauthn.create" | "webauthn.get"} type */
  function ask(type) {
    asked = { type, challenge: crypto.randomBytes(32).toString("base64url") };
    return asked.challenge;
  }

  /** @param {"webauthn.create" | "webauthn.get"} type */
  function answered(type) {
    const question = asked;
    asked = null;
    if (question?.type !== type) throw new Error("Nothing was asked");
    return question.challenge;
  }

  return {
    askCreate: () => ({ challenge: ask("webauthn.create") }),

    /**
     * The key to keep from a finished set up.
     * @param {any} answer
     * @returns {import("./types").HelloKey}
     */
    finishCreate(answer) {
      checkAnswer(answer, "webauthn.create", answered("webauthn.create"));
      const algorithm = answer.algorithm;
      if (algorithm !== ES256 && algorithm !== RS256) {
        throw new Error("Unknown key type");
      }
      const publicKey = bytes(answer.publicKey);
      const kind = crypto.createPublicKey({
        key: publicKey,
        format: "der",
        type: "spki",
      }).asymmetricKeyType;
      if (kind !== (algorithm === ES256 ? "ec" : "rsa")) {
        throw new Error("Unknown key type");
      }
      return {
        id: bytes(answer.id).toString("base64url"),
        publicKey: publicKey.toString("base64url"),
      };
    },

    /** @param {import("./types").HelloKey} key */
    askUnlock: (key) => ({ id: key.id, challenge: ask("webauthn.get") }),

    /**
     * @param {import("./types").HelloKey} key
     * @param {any} answer
     */
    finishUnlock(key, answer) {
      const { clientData, authenticator } = checkAnswer(
        answer,
        "webauthn.get",
        answered("webauthn.get"),
      );
      const signed = Buffer.concat([
        authenticator,
        crypto.createHash("sha256").update(clientData).digest(),
      ]);
      return crypto.verify(
        "sha256",
        signed,
        {
          key: Buffer.from(key.publicKey, "base64url"),
          format: "der",
          type: "spki",
        },
        bytes(answer.signature),
      );
    },
  };
}

module.exports = { HELLO_HOST: HOST, HELLO_ORIGIN: ORIGIN, createHello };
