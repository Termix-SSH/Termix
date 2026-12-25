import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { Client, Server, utils, type ConnectConfig } from "ssh2";
import { describe, expect, it } from "vitest";
import { applyCertificateAuth as sdkCertificateAuth } from "../../../../packages/plugin-sdk/src/ssh-certs.js";
import { applyCertificateAuth } from "../../hosts/ssh-certs.js";

const hostKey = utils.generateKeyPairSync("ed25519").private;

function readString(buffer: Buffer, at: number): [Buffer, number] {
  const end = at + 4 + buffer.readUInt32BE(at);
  return [buffer.subarray(at + 4, end), end];
}

interface CertLogin {
  /** Every algorithm name the client asked with, in order. */
  asked: string[];
  key: Buffer;
  signatureAlgorithm: string;
  signature: Buffer;
  signed: Buffer;
}

/** Logs in with a certificate and returns what the server received. */
async function certLogin(
  apply: typeof applyCertificateAuth,
  certType: string,
  privateKey: string,
  ident?: string,
): Promise<CertLogin> {
  const blob = Buffer.from(`certificate for ${certType}`);
  const asked: string[] = [];
  let login: Omit<CertLogin, "asked"> | undefined;
  const server = new Server({ hostKeys: [hostKey], ident }, (connection) => {
    connection.on("error", () => {});
    connection.on("authentication", (auth) => {
      if (auth.method !== "publickey") return auth.reject(["publickey"]);
      asked.push(auth.key.algo);
      if (auth.signature) {
        const [name, next] = readString(auth.signature, 0);
        login = {
          key: auth.key.data,
          signatureAlgorithm: name.toString(),
          signature: readString(auth.signature, next)[0],
          signed: auth.blob!,
        };
      }
      auth.accept();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const client = new Client();
  try {
    const config: ConnectConfig = {
      host: "127.0.0.1",
      port: (server.address() as AddressInfo).port,
    };
    await apply(
      config,
      client,
      { privateKey, certificate: `${certType} ${blob.toString("base64")}` },
      "tester",
    );
    await new Promise<void>((resolve, reject) => {
      client.on("ready", resolve).on("error", reject);
      client.connect(config);
    });
    expect(login?.key.equals(blob)).toBe(true);
    return { asked, ...login! };
  } finally {
    client.end();
    server.close();
  }
}

const rsa = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
});
const RSA_CERT = "ssh-rsa-cert-v01@openssh.com";

describe.each([
  ["Termix", applyCertificateAuth],
  ["the plugin SDK", sdkCertificateAuth],
])("certificate logins from %s", (_name, apply) => {
  it("signs RSA certificates with SHA-2 when the server takes it", async () => {
    const login = await certLogin(apply, RSA_CERT, rsa.privateKey);
    expect(new Set(login.asked)).toEqual(
      new Set(["rsa-sha2-512-cert-v01@openssh.com"]),
    );
    expect(login.signatureAlgorithm).toBe("rsa-sha2-512");
    expect(
      crypto.verify("sha512", login.signed, rsa.publicKey, login.signature),
    ).toBe(true);
  });

  it("keeps the old RSA name for OpenSSH 7.4, which has no newer one", async () => {
    const login = await certLogin(
      apply,
      RSA_CERT,
      rsa.privateKey,
      "OpenSSH_7.4",
    );
    expect(new Set(login.asked)).toEqual(new Set([RSA_CERT]));
    expect(login.signatureAlgorithm).toBe("ssh-rsa");
    expect(
      crypto.verify("sha1", login.signed, rsa.publicKey, login.signature),
    ).toBe(true);
  });

  it("signs ed25519 certificates", async () => {
    const pair = utils.generateKeyPairSync("ed25519");
    const login = await certLogin(
      apply,
      "ssh-ed25519-cert-v01@openssh.com",
      pair.private,
    );
    expect(login.signatureAlgorithm).toBe("ssh-ed25519");
    const key = utils.parseKey(pair.public);
    if (key instanceof Error) throw key;
    expect(key.verify(login.signed, login.signature)).toBe(true);
  });

  it("signs ECDSA certificates", async () => {
    const pair = crypto.generateKeyPairSync("ec", {
      namedCurve: "P-256",
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "sec1", format: "pem" },
    });
    const login = await certLogin(
      apply,
      "ecdsa-sha2-nistp256-cert-v01@openssh.com",
      pair.privateKey,
    );
    expect(login.signatureAlgorithm).toBe("ecdsa-sha2-nistp256");
    const [r, next] = readString(login.signature, 0);
    const [s] = readString(login.signature, next);
    const part = (n: Buffer) =>
      Buffer.concat([Buffer.alloc(32), n]).subarray(-32);
    expect(
      crypto.verify(
        "sha256",
        login.signed,
        { key: pair.publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.concat([part(r), part(s)]),
      ),
    ).toBe(true);
  });
});
