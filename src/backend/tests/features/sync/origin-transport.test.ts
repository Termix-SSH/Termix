import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import type { SyncLinkInfo } from "../../../plugins/sdk/backend.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDefaultOriginReader,
  createOriginTransport,
  originRelayUrl,
} from "../../../features/sync/origin-transport.js";

function link(overrides: Partial<SyncLinkInfo> = {}): SyncLinkInfo {
  return {
    id: 1,
    userId: "local-1",
    serverUrl: "http://server.test",
    serverName: null,
    serverVersion: null,
    sessionToken: "tok",
    customHeaders: [],
    basicAuth: null,
    allowInvalidCertificate: false,
    clientCert: null,
    remoteUserId: null,
    remoteUsername: null,
    ...overrides,
  } as SyncLinkInfo;
}

const host = {
  id: 4,
  ip: "10.0.0.4",
  port: 22,
  userId: "local-1",
  syncId: "sync-4",
  connectionOrigin: null,
};

describe("origin transport", () => {
  let server: http.Server | null = null;

  afterEach(async () => {
    if (server) await new Promise((resolve) => server!.close(resolve));
    server = null;
  });

  it("builds the relay url with the sync id", () => {
    expect(originRelayUrl("https://a.test/", "x y")).toBe(
      "wss://a.test/plugin-ws/core/ssh-relay?syncId=x+y",
    );
  });

  it("claims only linked hosts whose origin is the server", async () => {
    let remoteDefault = false;
    const transport = createOriginTransport({
      links: async () => [link()],
      defaultRemote: () => remoteDefault,
    });
    await transport.refresh();

    expect(await transport.claims(4)).toBe(false);
    expect(await transport.claims(4, host)).toBe(false);
    expect(
      await transport.claims(4, { ...host, connectionOrigin: "remote" }),
    ).toBe(true);
    remoteDefault = true;
    expect(await transport.claims(4, host)).toBe(true);
    expect(
      await transport.claims(4, { ...host, connectionOrigin: "local" }),
    ).toBe(false);
    expect(await transport.claims(4, { ...host, localOnly: true })).toBe(false);
    expect(await transport.claims(4, { ...host, syncId: null })).toBe(false);
    expect(await transport.claims(4, { ...host, userId: "someone-else" })).toBe(
      false,
    );
  });

  it("counts a link made since the last refresh (Termix#1946)", async () => {
    let links: SyncLinkInfo[] = [];
    let clock = 0;
    const transport = createOriginTransport({
      links: async () => links,
      defaultRemote: () => true,
      now: () => clock,
    });
    await transport.refresh();
    links = [link()];
    // Asked again too soon after a refresh: no reload yet.
    expect(await transport.claims(4, host)).toBe(false);
    clock = 6_000;
    expect(await transport.claims(4, host)).toBe(true);
  });

  it("skips links that have no session", async () => {
    const transport = createOriginTransport({
      links: async () => [link({ sessionToken: null })],
      defaultRemote: () => true,
    });
    await transport.refresh();
    expect(await transport.claims(4, host)).toBe(false);
  });

  it("opens the relay with the link's token and headers", async () => {
    const seen: { url?: string; protocol?: string; header?: string } = {};
    server = http.createServer();
    const wss = new WebSocketServer({
      server,
      handleProtocols: (protocols) => protocols.values().next().value ?? false,
    });
    wss.on("connection", (socket, request) => {
      seen.url = request.url;
      seen.protocol = String(request.headers["sec-websocket-protocol"]);
      seen.header = String(request.headers["x-access"]);
      socket.on("message", (data) => socket.send(data));
    });
    await new Promise<void>((resolve) =>
      server!.listen(0, "127.0.0.1", resolve),
    );
    const port = (server.address() as AddressInfo).port;

    const transport = createOriginTransport({
      links: async () => [
        link({
          serverUrl: `http://127.0.0.1:${port}`,
          customHeaders: [{ name: "X-Access", value: "yes" }],
        }),
      ],
      defaultRemote: () => true,
    });
    await transport.refresh();
    const stream = await transport.open(host);
    const echoed = new Promise<string>((resolve) =>
      stream.once("data", (data: Buffer) => resolve(data.toString())),
    );
    stream.write("SSH-2.0-x\r\n");
    expect(await echoed).toBe("SSH-2.0-x\r\n");
    expect(seen.url).toBe("/plugin-ws/core/ssh-relay?syncId=sync-4");
    expect(seen.protocol).toBe("termix.jwt.tok");
    expect(seen.header).toBe("yes");
    stream.destroy();
    wss.close();
  });
});

describe("desktop default origin", () => {
  it("asks Termix and caches the answer briefly", async () => {
    let origin: "local" | "remote" = "remote";
    let asked = 0;
    let time = 0;
    const read = createDefaultOriginReader(
      async () => {
        asked++;
        return origin;
      },
      () => time,
    );
    expect(await read()).toBe(true);
    origin = "local";
    expect(await read()).toBe(true);
    time = 10_000;
    expect(await read()).toBe(false);
    expect(asked).toBe(2);
  });

  it("is local on an older Termix or when the read fails", async () => {
    expect(await createDefaultOriginReader(undefined)()).toBe(false);
    expect(
      await createDefaultOriginReader(async () => {
        throw new Error("gone");
      })(),
    ).toBe(false);
  });
});
