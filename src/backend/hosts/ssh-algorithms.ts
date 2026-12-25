import { createRequire } from "module";
import type {
  ConnectConfig,
  CipherAlgorithm,
  KexAlgorithm,
  ServerHostKeyAlgorithm,
  MacAlgorithm,
} from "ssh2";

const nativeRequire = createRequire(import.meta.url);

// What ssh2 can do on this runtime. It refuses to connect when it is offered
// anything else, and the desktop app's crypto has fewer algorithms than Node.
const { SUPPORTED_CIPHER, SUPPORTED_KEX, poly1305Supported } = nativeRequire(
  "ssh2/lib/protocol/constants.js",
) as {
  SUPPORTED_CIPHER: string[];
  SUPPORTED_KEX: string[];
  poly1305Supported: boolean;
};
const { bindingAvailable } = nativeRequire("ssh2/lib/protocol/crypto.js") as {
  bindingAvailable: boolean;
};

const CHACHA = "chacha20-poly1305@openssh.com";
const MLKEM = "mlkem768x25519-sha256" as KexAlgorithm;

function filterCiphers(list: CipherAlgorithm[]): CipherAlgorithm[] {
  return list.filter((name) => {
    // ssh2's WASM poly1305 broke the transport on real servers, so chacha20
    // needs Node's own poly1305 or the native binding.
    if (name === CHACHA && !poly1305Supported && !bindingAvailable) {
      return false;
    }
    return SUPPORTED_CIPHER.includes(name);
  });
}

const LEGACY_SERVER_HOST_KEY: ServerHostKeyAlgorithm[] = ["ssh-rsa", "ssh-dss"];

const LEGACY_HMAC: MacAlgorithm[] = ["hmac-sha1", "hmac-md5"];

const LEGACY_CIPHER = filterCiphers(["3des-cbc"]);

export function buildSSHAlgorithms(
  allowLegacy: boolean,
): NonNullable<ConnectConfig["algorithms"]> {
  const kex: KexAlgorithm[] = [
    // Post-quantum. Missing from @types/ssh2.
    MLKEM,
    "curve25519-sha256",
    "curve25519-sha256@libssh.org",
    "ecdh-sha2-nistp521",
    "ecdh-sha2-nistp384",
    "ecdh-sha2-nistp256",
    "diffie-hellman-group-exchange-sha256",
    "diffie-hellman-group18-sha512",
    "diffie-hellman-group17-sha512",
    "diffie-hellman-group16-sha512",
    "diffie-hellman-group15-sha512",
    "diffie-hellman-group14-sha256",
  ];
  const serverHostKey: ServerHostKeyAlgorithm[] = [
    "ssh-ed25519",
    "ecdsa-sha2-nistp521",
    "ecdsa-sha2-nistp384",
    "ecdsa-sha2-nistp256",
    "rsa-sha2-512",
    "rsa-sha2-256",
  ];
  const hmac: MacAlgorithm[] = [
    "hmac-sha2-512-etm@openssh.com",
    "hmac-sha2-256-etm@openssh.com",
    "hmac-sha2-512",
    "hmac-sha2-256",
  ];
  const cipher = filterCiphers([
    // ssh2 sizes DH group exchange from the cipher key length. Prefer
    // AES-128-GCM to avoid 8192-bit prime validation on GEX-only hosts.
    "aes128-gcm@openssh.com",
    "aes256-gcm@openssh.com",
    "aes256-ctr",
    "aes192-ctr",
    "aes128-ctr",
    // After AES: it is slower here, and its 512-bit key asks for a huge GEX group.
    CHACHA,
    "aes256-cbc",
    "aes192-cbc",
    "aes128-cbc",
  ]);

  if (allowLegacy) {
    // Old servers offer 8192-bit primes for group exchange, which take half a
    // minute to check. Group 14 is what they have besides that.
    const exchange = kex.indexOf("diffie-hellman-group-exchange-sha256");
    kex.splice(exchange, 1);
    kex.push(
      "diffie-hellman-group14-sha1",
      "diffie-hellman-group-exchange-sha256",
      "diffie-hellman-group-exchange-sha1",
      "diffie-hellman-group1-sha1",
    );
    serverHostKey.push(...LEGACY_SERVER_HOST_KEY);
    hmac.push(...LEGACY_HMAC);
    cipher.push(...LEGACY_CIPHER);
  }

  return {
    kex: kex.filter((name) => SUPPORTED_KEX.includes(name)),
    serverHostKey,
    cipher,
    hmac,
    compress: ["none", "zlib@openssh.com", "zlib"],
  };
}
