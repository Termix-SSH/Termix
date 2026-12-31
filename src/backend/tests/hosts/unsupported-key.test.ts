import net from "node:net";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import ssh2 from "ssh2";
import {
  explainHostKeyError,
  unsupportedKeyType,
} from "../../hosts/unsupported-key.js";
import {
  parseSSHKey,
  preparePrivateKeyForSSH2,
} from "../../hosts/ssh-key-utils.js";
import { unreadableKeyMessage } from "../../hosts/stored-ssh-key.js";
import { classifyTestError } from "../../hosts/connect/test-connection.js";
import { buildSSHAlgorithms } from "../../hosts/ssh-algorithms.js";

const MLDSA = "ssh-mldsa44-ed25519";

function str(value: string | Buffer): Buffer {
  const data = Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, data]);
}

/**
 * The outer layer of an OpenSSH private key file, with a made up key inside.
 * The type sits in the public half, which is never encrypted.
 */
function privateKeyFile(type: string, cipher = "none", tail = ""): string {
  const count = Buffer.from([0, 0, 0, 1]);
  const body = Buffer.concat([
    Buffer.from("openssh-key-v1\0"),
    str(cipher),
    str(cipher === "none" ? "none" : "bcrypt"),
    str(""),
    count,
    str(Buffer.concat([str(type), str(Buffer.alloc(32, 1))])),
    str(`private part ${tail}`),
  ]).toString("base64");
  return [
    "-----BEGIN OPENSSH PRIVATE KEY-----",
    ...(body.match(/.{1,70}/g) ?? []),
    "-----END OPENSSH PRIVATE KEY-----",
    "",
  ].join("\n");
}

const message = `This key type is not supported yet (${MLDSA}). Use an Ed25519, ECDSA or RSA key.`;

describe("ML-DSA keys", () => {
  it.each([
    ["a private key", privateKeyFile(MLDSA)],
    ["an encrypted private key", privateKeyFile(MLDSA, "aes256-ctr")],
    ["a public key line", `${MLDSA} AAAAE3NzaC1tbGRzYQ== me@laptop`],
  ])("says it is not supported for %s", (_name, text) => {
    expect(unsupportedKeyType(text)).toBe(MLDSA);
    const parsed = parseSSHKey(text, "secret");
    expect(parsed).toMatchObject({ success: false, error: message });
    expect(unreadableKeyMessage(parsed.error)).toBe(message);
    expect(() => preparePrivateKeyForSSH2(text)).toThrow(message);
  });

  it.each([
    privateKeyFile("ssh-ed25519", "none", MLDSA),
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5 was-ssh-mldsa44-ed25519",
    "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----",
    "-----BEGIN RSA PRIVATE KEY-----\nMIIB\n-----END RSA PRIVATE KEY-----",
    "",
  ])("leaves other keys alone", (text) => {
    expect(unsupportedKeyType(text)).toBeNull();
  });
});

/** A server's first words, offering only the given host key type. */
function offering(type: string): net.Server {
  const names = [
    "curve25519-sha256",
    type,
    "aes128-ctr",
    "aes128-ctr",
    "hmac-sha2-256",
    "hmac-sha2-256",
    "none",
    "none",
    "",
    "",
  ];
  const payload = Buffer.concat([
    Buffer.from([20]),
    Buffer.alloc(16),
    ...names.map((name) => str(name)),
    Buffer.alloc(5),
  ]);
  const padding = 8 - ((payload.length + 5) % 8) + 8;
  const head = Buffer.alloc(5);
  head.writeUInt32BE(payload.length + padding + 1);
  head[4] = padding;
  const packet = Buffer.concat([head, payload, Buffer.alloc(padding)]);
  return net.createServer((socket) => {
    socket.on("error", () => {});
    socket.write("SSH-2.0-OpenSSH_10.6\r\n");
    socket.write(packet);
  });
}

describe("a server with only an ML-DSA host key", () => {
  it("gives an error that says why", async () => {
    const server = offering(MLDSA);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const client = new ssh2.Client();
    const error = await new Promise<Error>((resolve) => {
      client.on("error", resolve);
      client.connect({
        host: "127.0.0.1",
        port: (server.address() as AddressInfo).port,
        username: "test",
        algorithms: buildSSHAlgorithms(true),
      });
    });
    client.end();
    server.close();

    expect(explainHostKeyError(error).message).toBe(
      `Handshake failed: no matching host key format. Termix supports none of the server's host key types (${MLDSA} is not supported yet)`,
    );
    // Not reported as a changed host key.
    expect(classifyTestError(error)).toBe("host-key-type");
  });
});
