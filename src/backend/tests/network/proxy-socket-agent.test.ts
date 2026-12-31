import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { webSocketAgent } from "../../network/proxy-socket-agent.js";

const closing: Array<() => void> = [];

async function listen(server: net.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closing.push(() => server.close());
  return (server.address() as AddressInfo).port;
}

/** Says back what it hears. */
async function echoServer(server: http.Server): Promise<number> {
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket) => {
    socket.on("message", (data) => socket.send(String(data)));
  });
  return listen(server);
}

/** Lets everything through to `port`, whatever name was asked for. */
async function httpProxy(port: number, asked: string[]): Promise<number> {
  const proxy = http.createServer();
  proxy.on("connect", (request, client) => {
    asked.push(
      `${request.url} ${request.headers["proxy-authorization"] ?? ""}`.trim(),
    );
    const target = net.connect(port, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 OK\r\n\r\n");
      target.pipe(client).pipe(target);
    });
    target.on("error", () => client.destroy());
    client.on("error", () => target.destroy());
  });
  return listen(proxy);
}

async function socksProxy(port: number, asked: string[]): Promise<number> {
  const proxy = net.createServer((client) => {
    client.on("error", () => undefined);
    client.once("data", () => {
      client.write(Buffer.from([5, 0]));
      client.once("data", (request) => {
        const length = request[4];
        asked.push(request.toString("latin1", 5, 5 + length));
        const target = net.connect(port, "127.0.0.1", () => {
          client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          target.pipe(client).pipe(target);
        });
        target.on("error", () => client.destroy());
      });
    });
  });
  return listen(proxy);
}

async function sayHello(
  url: string,
  options: WebSocket.ClientOptions = {},
): Promise<string> {
  const socket = new WebSocket(url, {
    ...options,
    agent: await webSocketAgent(url),
  });
  closing.push(() => socket.terminate());
  return new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.once("open", () => socket.send("hello"));
    socket.once("message", (data) => resolve(String(data)));
  });
}

function certificate(): { key: Buffer; cert: Buffer } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tmx-proxy-"));
  closing.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [key, cert] = ["key", "cert"].map((name) => path.join(dir, name));
  execFileSync(
    "openssl",
    `req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj /CN=termix.test -keyout ${key} -out ${cert}`.split(
      " ",
    ),
    { stdio: "ignore" },
  );
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const close of closing.splice(0).reverse()) close();
});

function useProxy(url: string) {
  for (const name of ["http_proxy", "HTTPS_PROXY", "HTTP_PROXY", "no_proxy"]) {
    vi.stubEnv(name, "");
  }
  vi.stubEnv("NO_PROXY", "");
  vi.stubEnv("https_proxy", url);
}

describe("webSocketAgent", () => {
  it("is not there without a proxy", async () => {
    useProxy("");
    expect(await webSocketAgent("wss://termix.test/x")).toBeUndefined();
  });

  it("goes through an HTTP proxy with its login", async () => {
    const asked: string[] = [];
    const port = await echoServer(http.createServer());
    useProxy(`http://me:p%40ss@127.0.0.1:${await httpProxy(port, asked)}`);
    expect(await sayHello("ws://termix.test:8080/relay")).toBe("hello");
    const login = Buffer.from("me:p@ss").toString("base64");
    expect(asked).toEqual([`termix.test:8080 Basic ${login}`]);
  });

  it("goes through a SOCKS proxy", async () => {
    const asked: string[] = [];
    const port = await echoServer(http.createServer());
    useProxy(`socks5://127.0.0.1:${await socksProxy(port, asked)}`);
    expect(await sayHello("ws://termix.test/relay")).toBe("hello");
    expect(asked).toEqual(["termix.test"]);
  });

  it("still checks the server's certificate behind the proxy", async () => {
    const own = certificate();
    const port = await echoServer(https.createServer(own));
    useProxy(`http://127.0.0.1:${await httpProxy(port, [])}`);
    const url = "wss://termix.test/relay";
    await expect(sayHello(url)).rejects.toThrow(/self.signed/i);
    expect(await sayHello(url, { ca: own.cert })).toBe("hello");
    expect(await sayHello(url, { rejectUnauthorized: false })).toBe("hello");
  });

  it("says why when the proxy refuses", async () => {
    const proxy = http.createServer();
    proxy.on("connect", (_request, client) => {
      client.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
    });
    useProxy(`http://127.0.0.1:${await listen(proxy)}`);
    await expect(sayHello("ws://termix.test/relay")).rejects.toThrow(/407/);
  });
});
