import { afterEach, describe, expect, it } from "vitest";
import net from "net";
import type { AddressInfo } from "net";
import { createSocks5Connection } from "../../network/proxy-helper.js";
import type { ProxyNode } from "../../../types/index.js";

const BANNER = "SSH-2.0-early\r\n";
const servers: net.Server[] = [];
const sockets = new Set<net.Socket>();

async function listen(onSocket: (socket: net.Socket) => void) {
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    onSocket(socket);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return (server.address() as AddressInfo).port;
}

/** Sends the proxy's answer and the target's first words in one packet. */
const httpProxy = () =>
  listen((socket) =>
    socket.once("data", () =>
      socket.write(`HTTP/1.1 200 Connection established\r\n\r\n${BANNER}`),
    ),
  );

const SOCKS_OK = Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
const socksProxy = () =>
  listen((socket) =>
    socket.once("data", () => {
      socket.write(Buffer.from([5, 0]));
      socket.once("data", () =>
        socket.write(Buffer.concat([SOCKS_OK, Buffer.from(BANNER)])),
      );
    }),
  );

/** Speaks SOCKS once, then is an HTTP proxy, as a chain through one port. */
const socksThenHttp = () =>
  listen((socket) =>
    socket.once("data", () => {
      socket.write(Buffer.from([5, 0]));
      socket.once("data", () => {
        socket.write(SOCKS_OK);
        socket.once("data", () =>
          socket.write(`HTTP/1.1 200 OK\r\n\r\n${BANNER}`),
        );
      });
    }),
  );
const httpThenSocks = () =>
  listen((socket) =>
    socket.once("data", () => {
      socket.write("HTTP/1.1 200 OK\r\n\r\n");
      socket.once("data", () => {
        socket.write(Buffer.from([5, 0]));
        socket.once("data", () =>
          socket.write(Buffer.concat([SOCKS_OK, Buffer.from(BANNER)])),
        );
      });
    }),
  );

/** Listens late, the way the SSH client does after its own setup. */
async function firstWords(chain: ProxyNode[]): Promise<string> {
  const socket = await createSocks5Connection("10.0.0.5", 22, {
    useSocks5: true,
    socks5ProxyChain: chain,
  });
  await new Promise((r) => setTimeout(r, 40));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("nothing came")), 1000);
    socket!.once("data", (chunk: Buffer) => {
      clearTimeout(timer);
      socket!.destroy();
      resolve(chunk.toString());
    });
    socket!.resume();
  });
}

afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  await Promise.all(
    servers.splice(0).map((s) => new Promise((r) => s.close(r))),
  );
});

describe("what the server says before anyone listens", () => {
  const host = "127.0.0.1";

  it("is kept behind an HTTP proxy", async () => {
    const port = await httpProxy();
    expect(await firstWords([{ host, port, type: "http" }])).toBe(BANNER);
  });

  it("is kept behind a SOCKS proxy", async () => {
    const port = await socksProxy();
    expect(await firstWords([{ host, port, type: "socks5" }])).toBe(BANNER);
  });

  it("is kept behind a mixed chain, both ways round", async () => {
    const first = await socksThenHttp();
    expect(
      await firstWords([
        { host, port: first, type: "socks5" },
        { host, port: 1, type: "http" },
      ]),
    ).toBe(BANNER);
    const second = await httpThenSocks();
    expect(
      await firstWords([
        { host, port: second, type: "http" },
        { host, port: 1, type: "socks5" },
      ]),
    ).toBe(BANNER);
  });
});

describe("an HTTP proxy that hangs up", () => {
  it("fails right away instead of after the timeout", async () => {
    const port = await listen((socket) =>
      socket.once("data", () => socket.end()),
    );
    await expect(
      createSocks5Connection("10.0.0.5", 22, {
        useSocks5: true,
        socks5ProxyChain: [{ host: "127.0.0.1", port, type: "http" }],
      }),
    ).rejects.toThrow("closed the connection");
  });
});
