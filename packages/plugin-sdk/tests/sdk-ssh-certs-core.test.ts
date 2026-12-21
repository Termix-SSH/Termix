import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Client, ConnectConfig } from "ssh2";
import { applyCertificateAuth } from "../src/ssh-certs.js";

const CERT_TYPE = "ecdsa-sha2-nistp256-cert-v01@openssh.com";
const CERT_BLOB = Buffer.from("certificate blob");

function ecKey(): string {
  const { privateKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  return privateKey.export({ type: "sec1", format: "pem" }) as string;
}

function fakeClient() {
  const protocol = {
    authPK: vi.fn(() => "plain"),
    _kex: { sessionID: Buffer.from("session") },
    _packetRW: {
      write: {
        allocStart: 5,
        alloc: (length: number) => Buffer.alloc(length + 5),
        finalize: (packet: Buffer) => packet,
      },
    },
    _authsQueue: [] as string[],
    _debug: vi.fn(),
    _cipher: { encrypt: vi.fn() },
  };
  const client = {
    _protocol: undefined as typeof protocol | undefined,
    connect: vi.fn(function (this: { _protocol?: unknown }) {
      return this;
    }),
  };
  return { client, protocol };
}

type Key = {
  type: string;
  sign: (data: Buffer, algo?: string) => Buffer | Error;
  getPublicSSH: () => Buffer;
};

async function setUp() {
  const config: ConnectConfig = {};
  const { client, protocol } = fakeClient();
  await applyCertificateAuth(
    config,
    client as unknown as Client,
    {
      privateKey: ecKey(),
      certificate: `${CERT_TYPE} ${CERT_BLOB.toString("base64")} me@host`,
    },
    "deploy",
  );
  let key: Key | undefined;
  const next = vi.fn((auth: { key?: Key } | false) => {
    if (auth && auth.key) key = auth.key;
  });
  config.authHandler!(["publickey"], false, next as never);
  return { config, client, protocol, next, key: key! };
}

describe("applyCertificateAuth on a real ssh2 client", () => {
  it("offers the certificate once through the auth handler", async () => {
    const { config, next, key } = await setUp();
    expect(config.username).toBe("deploy");
    expect(next).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "publickey", username: "deploy" }),
    );
    expect(key.type).toBe(CERT_TYPE);
    const pubSym = Object.getOwnPropertySymbols(key).find(
      (s) => String(s) === "Symbol(Public key SSH)",
    )!;
    expect((key as unknown as Record<symbol, Buffer>)[pubSym]).toEqual(
      CERT_BLOB,
    );
    config.authHandler!(["publickey"], false, next as never);
    expect(next).toHaveBeenLastCalledWith(false);
  });

  it("skips the certificate when the server does not take public keys", async () => {
    const config: ConnectConfig = {};
    await applyCertificateAuth(
      config,
      fakeClient().client as unknown as Client,
      { privateKey: Buffer.from(ecKey()), certificate: `${CERT_TYPE} AAAA` },
      "deploy",
    );
    const next = vi.fn();
    config.authHandler!(["password"], false, next as never);
    expect(next).toHaveBeenCalledWith(false);
  });

  it("turns ECDSA DER signatures into SSH wire format", async () => {
    const { key } = await setUp();
    const signature = key.sign(Buffer.from("data")) as Buffer;
    expect(signature[0]).not.toBe(0x30);
    const rLen = signature.readUInt32BE(0);
    const sLen = signature.readUInt32BE(4 + rLen);
    expect(4 + rLen + 4 + sLen).toBe(signature.length);
    // The cert algorithm is cut back to the base one before signing.
    expect(key.sign(Buffer.from("data"), CERT_TYPE)).toBeInstanceOf(Error);
  });

  it("rewrites the signature wrapper to the base algorithm after connect", async () => {
    const { client, protocol, key } = await setUp();
    client._protocol = protocol;
    const original = protocol.authPK;
    client.connect({});
    expect(protocol.authPK).not.toBe(original);

    // Plain key auth goes to ssh2 as before.
    expect(protocol.authPK("deploy", { type: "ssh-ed25519" }, undefined)).toBe(
      "plain",
    );
    expect(original).toHaveBeenCalledTimes(1);

    let signed: Buffer | undefined;
    protocol.authPK("deploy", key, undefined, (data, done) => {
      signed = data;
      done(Buffer.from("sig"));
    });
    expect(signed?.includes(Buffer.from("ssh-connection"))).toBe(true);
    expect(protocol._authsQueue).toEqual(["publickey"]);
    const packet = protocol._cipher.encrypt.mock.calls[0][0] as Buffer;
    expect(packet.includes(Buffer.from(CERT_TYPE))).toBe(true);
    expect(packet.includes(Buffer.from("ecdsa-sha2-nistp256\0"))).toBe(true);
    expect(packet.subarray(-3).toString()).toBe("sig");
  });

  it("leaves connect alone when ssh2 has no protocol yet", async () => {
    const { client } = await setUp();
    expect(client.connect({})).toBe(client);
  });

  it("refuses a bad certificate or key", async () => {
    await expect(
      applyCertificateAuth(
        {},
        fakeClient().client as unknown as Client,
        { privateKey: ecKey(), certificate: CERT_TYPE },
        "deploy",
      ),
    ).rejects.toThrow("Invalid certificate format");
    await expect(
      applyCertificateAuth(
        {},
        fakeClient().client as unknown as Client,
        { privateKey: "not a key", certificate: `${CERT_TYPE} AAAA` },
        "deploy",
      ),
    ).rejects.toThrow("Failed to parse private key");
    await expect(
      applyCertificateAuth(
        {},
        fakeClient().client as unknown as Client,
        {
          privateKey: ecKey(),
          certificate: `${CERT_TYPE} AAAA`,
          passphrase: "unused",
        },
        "deploy",
      ),
    ).resolves.toBeUndefined();
  });
});
