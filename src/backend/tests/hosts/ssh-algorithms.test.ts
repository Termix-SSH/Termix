import { generateKeyPairSync } from "node:crypto";
import net from "node:net";
import { Client, Server } from "ssh2";
import { describe, expect, it } from "vitest";
import { buildSSHAlgorithms } from "../../hosts/ssh-algorithms.js";

// An SSH peer advertising only DH group exchange. Stop after the client's
// plaintext GEX request, before expensive prime validation or authentication.
async function requestedGroupBits(): Promise<number> {
  const name = (value: string) => {
    const data = Buffer.from(value);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    return Buffer.concat([size, data]);
  };
  const payload = Buffer.concat([
    Buffer.from([20]),
    Buffer.alloc(16),
    ...[
      "diffie-hellman-group-exchange-sha256",
      "rsa-sha2-256",
      "aes256-gcm@openssh.com,aes128-gcm@openssh.com",
      "aes256-gcm@openssh.com,aes128-gcm@openssh.com",
      "hmac-sha2-256",
      "hmac-sha2-256",
      "none",
      "none",
      "",
      "",
    ].map(name),
    Buffer.alloc(5),
  ]);
  const padding = 8 - ((payload.length + 5) % 8) + 8;
  const header = Buffer.alloc(5);
  header.writeUInt32BE(payload.length + padding + 1);
  header[4] = padding;
  const client = new Client();
  let peer: net.Socket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const server = net.createServer();
  try {
    const result = new Promise<number>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("No SSH group request")), 3000);
      client.on("error", reject);
      server.on("connection", (socket) => {
        peer = socket;
        let buffer = Buffer.alloc(0);
        let banner = false;
        socket.write(
          Buffer.concat([
            Buffer.from("SSH-2.0-OpenSSH_7.4\r\n"),
            header,
            payload,
            Buffer.alloc(padding),
          ]),
        );
        socket.on("data", (chunk) => {
          buffer = Buffer.concat([buffer, chunk]);
          if (!banner) {
            const end = buffer.indexOf("\n");
            if (end < 0) return;
            buffer = buffer.subarray(end + 1);
            banner = true;
          }
          while (buffer.length >= 5) {
            const length = buffer.readUInt32BE(0) + 4;
            if (buffer.length < length) return;
            if (buffer[5] === 34) resolve(buffer.readUInt32BE(10));
            buffer = buffer.subarray(length);
          }
        });
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    client.connect({
      host: "127.0.0.1",
      port: (server.address() as net.AddressInfo).port,
      username: "test",
      algorithms: buildSSHAlgorithms(false),
    });
    return await result;
  } finally {
    clearTimeout(timer);
    client.destroy();
    peer?.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("legacy key exchange", () => {
  it("tries group 14 before group exchange, after every modern one", () => {
    const kex = buildSSHAlgorithms(true).kex as string[];
    const at = (name: string) => kex.indexOf(name);
    expect(at("diffie-hellman-group14-sha256")).toBeLessThan(
      at("diffie-hellman-group14-sha1"),
    );
    expect(at("diffie-hellman-group14-sha1")).toBeLessThan(
      at("diffie-hellman-group-exchange-sha256"),
    );
    expect(new Set(kex).size).toBe(kex.length);
    expect(buildSSHAlgorithms(false).kex).not.toContain(
      "diffie-hellman-group14-sha1",
    );
  });
});

describe("SSH cipher preference", () => {
  it("requests a 3072-bit group from a GEX-only peer offering both GCM ciphers", async () => {
    expect(await requestedGroupBits()).toBe(3072);
  });

  it("still connects when a server only supports AES-256-GCM", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const server = new Server(
      {
        hostKeys: [privateKey.export({ type: "pkcs1", format: "pem" })],
        algorithms: { cipher: ["aes256-gcm@openssh.com"] },
      },
      (peer) => {
        peer.on("authentication", (auth) => auth.accept());
      },
    );
    const client = new Client();
    try {
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      await new Promise<void>((resolve, reject) => {
        client.once("ready", resolve).once("error", reject);
        client.connect({
          host: "127.0.0.1",
          port: (server.address() as net.AddressInfo).port,
          username: "test",
          readyTimeout: 2000,
          algorithms: buildSSHAlgorithms(false),
        });
      });
    } finally {
      client.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // A server that only has the given algorithms; returns what was agreed on.
  async function negotiate(
    offered: Record<string, string[]>,
  ): Promise<{ kex: string; cipher: string; received: number }> {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const size = 3 * 1024 * 1024;
    const server = new Server(
      {
        hostKeys: [privateKey.export({ type: "pkcs1", format: "pem" })],
        algorithms: offered as never,
      },
      (peer) => {
        peer.on("error", () => {});
        peer.on("authentication", (auth) => auth.accept());
        peer.on("session", (accept) =>
          accept().on("exec", (acceptExec) => {
            const stream = acceptExec();
            stream.end(Buffer.alloc(size, 7));
          }),
        );
      },
    );
    const client = new Client();
    try {
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      let agreed = { kex: "", cipher: "" };
      client.once("handshake", (info) => {
        agreed = { kex: info.kex, cipher: info.cs.cipher };
      });
      await new Promise<void>((resolve, reject) => {
        client.once("ready", resolve).once("error", reject);
        client.connect({
          host: "127.0.0.1",
          port: (server.address() as net.AddressInfo).port,
          username: "test",
          readyTimeout: 5000,
          algorithms: buildSSHAlgorithms(false),
        });
      });
      const received = await new Promise<number>((resolve, reject) => {
        client.exec("x", (error, stream) => {
          if (error) return reject(error);
          let bytes = 0;
          stream.on("data", (chunk: Buffer) => (bytes += chunk.length));
          stream.on("close", () => resolve(bytes));
        });
      });
      return { ...agreed, received };
    } finally {
      client.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it("picks the post-quantum key exchange when the server has it", async () => {
    const result = await negotiate({
      kex: ["curve25519-sha256", "mlkem768x25519-sha256"],
    });
    expect(result.kex).toBe("mlkem768x25519-sha256");
    expect(result.cipher).toBe("aes128-gcm@openssh.com");
  });

  it("reaches a server that only has chacha20-poly1305", async () => {
    const result = await negotiate({
      cipher: ["chacha20-poly1305@openssh.com"],
    });
    expect(result.cipher).toBe("chacha20-poly1305@openssh.com");
    expect(result.received).toBe(3 * 1024 * 1024);
  });

  it("prefers AES over chacha20", () => {
    const cipher = buildSSHAlgorithms(true).cipher as string[];
    expect(cipher.indexOf("chacha20-poly1305@openssh.com")).toBeGreaterThan(
      cipher.indexOf("aes128-ctr"),
    );
  });

  it.each([false, true])(
    "offers the post-quantum key exchange first, legacy %s",
    (legacy) => {
      expect(buildSSHAlgorithms(legacy).kex).toHaveProperty(
        "0",
        "mlkem768x25519-sha256",
      );
    },
  );

  it("keeps legacy algorithms opt-in", () => {
    expect(buildSSHAlgorithms(false).kex).not.toContain(
      "diffie-hellman-group-exchange-sha1",
    );
    expect(buildSSHAlgorithms(true).kex).toContain(
      "diffie-hellman-group-exchange-sha1",
    );
  });
});
