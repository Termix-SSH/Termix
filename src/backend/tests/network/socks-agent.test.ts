import { createServer, Socket, type AddressInfo, type Server } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { fetch as undiciFetch } from "undici";
import {
  createSocksAgent,
  isSocksProxyUrl,
} from "../../network/socks-agent.js";

const servers: Array<{ close: () => void }> = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

function listen(server: Server | ReturnType<typeof createHttpServer>) {
  servers.push(server);
  return new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve((server.address() as AddressInfo).port),
    ),
  );
}

/** A minimal SOCKS5 server, no auth, CONNECT only. Records where it went. */
function socks5Server(seen: string[]) {
  return createServer((client: Socket) => {
    client.once("data", () => {
      client.write(Buffer.from([5, 0]));
      client.once("data", (request: Buffer) => {
        const kind = request[3];
        let host: string;
        let offset: number;
        if (kind === 1) {
          host = [...request.subarray(4, 8)].join(".");
          offset = 8;
        } else {
          const length = request[4];
          host = request.subarray(5, 5 + length).toString();
          offset = 5 + length;
        }
        const port = request.readUInt16BE(offset);
        seen.push(`${host}:${port}`);
        const upstream = new Socket();
        upstream.connect(
          port,
          host === "localhost" ? "127.0.0.1" : host,
          () => {
            client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
            client.pipe(upstream);
            upstream.pipe(client);
          },
        );
        upstream.on("error", () => client.destroy());
      });
    });
  });
}

describe("createSocksAgent (#2020)", () => {
  it("knows SOCKS proxy URLs", () => {
    expect(isSocksProxyUrl("socks5://127.0.0.1:1080")).toBe(true);
    expect(isSocksProxyUrl("SOCKS://h:1")).toBe(true);
    expect(isSocksProxyUrl("socks4a://h:1")).toBe(true);
    expect(isSocksProxyUrl("http://h:1")).toBe(false);
  });

  it("sends a request through the SOCKS proxy", async () => {
    const http = createHttpServer((_req, res) => res.end("through socks"));
    const httpPort = await listen(http);
    const seen: string[] = [];
    const socksPort = await listen(socks5Server(seen));

    const response = await undiciFetch(`http://127.0.0.1:${httpPort}/info`, {
      dispatcher: createSocksAgent(`socks5://127.0.0.1:${socksPort}`) as never,
    });
    expect(await response.text()).toBe("through socks");
    expect(seen).toEqual([`127.0.0.1:${httpPort}`]);
  });

  it("fails when the proxy is not there", async () => {
    const closed = createServer();
    const port = await listen(closed);
    closed.close();
    await expect(
      undiciFetch("http://127.0.0.1:1/", {
        dispatcher: createSocksAgent(`socks5://127.0.0.1:${port}`) as never,
      }),
    ).rejects.toThrow();
  });
});
