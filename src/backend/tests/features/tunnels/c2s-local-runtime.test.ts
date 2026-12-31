import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";
import {
  createC2SRuntime,
  keepSocketAlive,
} from "../../../features/tunnels/c2s-local/runtime";

class Socket extends EventEmitter {
  readyState = 1;
  send = vi.fn();
  close = vi.fn(() => {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit("close");
  });
  ready() {
    this.emit("message", Buffer.from(JSON.stringify({ type: "ready" })), false);
  }
}

function setup(link: unknown = defaultLink) {
  const sockets: Socket[] = [];
  const urls: string[] = [];
  let incoming!: (socket: EventEmitter) => void;
  const server = Object.assign(new EventEmitter(), {
    listen: (_options: unknown, ready?: () => void) => {
      if (ready) ready();
      else queueMicrotask(() => server.emit("listening"));
    },
    close: vi.fn((done?: () => void) => done?.()),
  });
  const attachAuth = vi.fn();
  const statuses = vi.fn();
  const getLink = vi.fn(async () => link as never);
  const runtime = createC2SRuntime({
    getLink,
    linkJson: async () => ({ id: 9, name: "jump" }),
    relayPath: "/plugin-ws/tunnels/c2s/stream",
    attachAuth,
    onStatuses: statuses,
    log: vi.fn(),
    createWebSocket: (url) => {
      const socket = new Socket();
      sockets.push(socket);
      urls.push(url);
      setTimeout(() => socket.emit("open"), 0);
      return socket as unknown as WebSocket;
    },
    netImpl: {
      createServer: ((...args: unknown[]) => {
        const callback = args.at(-1) as typeof incoming | undefined;
        if (typeof callback === "function") incoming = callback;
        return server;
      }) as never,
      createConnection: vi.fn() as never,
    },
  });
  return {
    runtime,
    sockets,
    urls,
    server,
    attachAuth,
    statuses,
    getLink,
    incoming: () => incoming,
  };
}

const defaultLink = {
  serverUrl: "https://server.example/termix/",
  token: "jwt",
  headers: { Cookie: "jwt=jwt" },
  allowInvalidCertificate: false,
};

describe("client tunnel runtime", () => {
  it.each(["dynamic", "local"])(
    "destroys the %s client socket when async relay setup fails",
    async (mode) => {
      const { runtime, sockets, getLink, incoming } = setup();
      const tunnel = {
        name: "setup-failure",
        mode,
        sourceHostId: 7,
        sourcePort: 1080,
        endpointPort: 8080,
      };
      const local = Object.assign(new EventEmitter(), {
        destroy: vi.fn(),
        write: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
      });
      try {
        await runtime.start(tunnel, 0);
        await vi.waitFor(() => expect(sockets[0]?.send).toHaveBeenCalled());
        sockets[0].ready();
        await vi.waitFor(() =>
          expect(runtime.statuses()[tunnel.name]?.connected).toBe(true),
        );
        getLink.mockRejectedValueOnce(new Error("Link lookup failed"));
        incoming()(local);
        if (mode === "dynamic") {
          // SOCKS5 greeting and CONNECT to 127.0.0.1:8080.
          local.emit(
            "data",
            Buffer.from([5, 1, 0, 5, 1, 0, 1, 127, 0, 0, 1, 0x1f, 0x90]),
          );
        }
        await vi.waitFor(() => expect(local.destroy).toHaveBeenCalled());
        expect(local.pause).toHaveBeenCalled();
        expect(getLink).toHaveBeenCalledTimes(2);
      } finally {
        await runtime.stop(tunnel.name);
      }
    },
  );

  it("preserves flowing socket data while the relay link is being resolved", async () => {
    let resolveLink!: (link: typeof defaultLink) => void;
    const link = new Promise<typeof defaultLink>((resolve) => {
      resolveLink = resolve;
    });
    const { runtime, sockets } = setup(link);
    const local = new PassThrough();
    // SOCKS negotiation leaves the socket flowing after removing its handler.
    const negotiation = () => {};
    local.on("data", negotiation);
    local.removeListener("data", negotiation);
    const initialData = Buffer.from("POST /login HTTP/1.1\r\n");
    const first = Buffer.from("Content-Length: 4\r\n\r\n");
    const second = Buffer.from("test");

    try {
      const opening = runtime.openRelay(
        { name: "socks" },
        "service.example",
        8080,
        local as never,
        initialData,
      );
      local.write(first);
      // Let the stream process incoming bytes while getLink is still pending.
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(sockets).toHaveLength(0);
      resolveLink(defaultLink);
      await opening;
      local.write(second);
      // Data must wait for the relay's ready message, including initialData.
      expect(
        sockets[0].send.mock.calls.filter(([data]) => Buffer.isBuffer(data)),
      ).toHaveLength(0);
      sockets[0].ready();
      await vi.waitFor(() => {
        const forwarded = sockets[0].send.mock.calls
          .map(([data]) => data)
          .filter(Buffer.isBuffer);
        expect(Buffer.concat(forwarded)).toEqual(
          Buffer.concat([initialData, first, second]),
        );
      });
    } finally {
      local.destroy();
      for (const socket of sockets) socket.close();
    }
  });

  it("holds the preflight open, refuses early connections and stops cleanly", async () => {
    const { runtime, sockets, urls, server, attachAuth, incoming } = setup();
    const tunnel = {
      name: "socks",
      mode: "dynamic",
      sourceHostId: 7,
      sourcePort: 1080,
    };
    await runtime.start(tunnel, 0);
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    await vi.waitFor(() => expect(sockets[0].send).toHaveBeenCalled());
    expect(urls[0]).toBe(
      "wss://server.example/termix/plugin-ws/tunnels/c2s/stream",
    );
    expect(attachAuth).toHaveBeenCalledWith(sockets[0], "socks");

    const premature = Object.assign(new EventEmitter(), { destroy: vi.fn() });
    incoming()(premature);
    expect(premature.destroy).toHaveBeenCalledOnce();
    expect(JSON.parse(sockets[0].send.mock.calls[0][0])).toMatchObject({
      type: "test",
      keepAlive: true,
      tunnelConfig: { sessionId: expect.any(String) },
    });

    sockets[0].ready();
    await vi.waitFor(() =>
      expect(runtime.runtimes.get("socks")?.status.connected).toBe(true),
    );
    expect(sockets[0].close).not.toHaveBeenCalled();

    await runtime.stop("socks");
    expect(sockets[0].readyState).toBe(3);
    expect(server.close).toHaveBeenCalled();
    expect(runtime.runtimes.size).toBe(0);
  });

  it("does not retain a socket for a standalone test or a stopped runtime", async () => {
    const { runtime, sockets } = setup();
    const test = runtime.testRelay({ name: "test" });
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    sockets[0].ready();
    expect(await test).toEqual({ success: true });
    expect(sockets[0].close).toHaveBeenCalledOnce();
    expect(
      await runtime.testRelay(
        { name: "stopped" },
        undefined,
        undefined,
        {} as never,
      ),
    ).toEqual({ success: false, error: "Tunnel stopped" });
    expect(sockets).toHaveLength(1);
  });

  it("keeps the relay's reason when it closes after an error", async () => {
    const { runtime, sockets } = setup();
    const entry = {
      status: { connected: true, status: "CONNECTED" },
      sockets: new Set(),
      sourcePort: 1,
      bindHost: "127.0.0.1",
    };
    runtime.runtimes.set("web", entry as never);
    const test = runtime.testRelay(
      { name: "web" },
      "127.0.0.1",
      8443,
      entry as never,
    );
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    sockets[0].emit(
      "message",
      Buffer.from(
        JSON.stringify({
          type: "error",
          error: "Target 127.0.0.1:8443 refused",
        }),
      ),
      false,
    );
    sockets[0].close();
    expect(await test).toMatchObject({ success: false });
    expect(runtime.runtimes.get("web")?.status.reason).toBe(
      "Target 127.0.0.1:8443 refused",
    );
  });

  it("keeps the tunnel connected when one connection fails, but not on a signed out error", async () => {
    const { runtime, sockets } = setup();
    runtime.runtimes.set("web", {
      status: { connected: true, status: "CONNECTED" },
      sockets: new Set(),
      sourcePort: 1,
      bindHost: "127.0.0.1",
    } as never);
    const local = () =>
      Object.assign(new EventEmitter(), {
        destroy: vi.fn(),
        write: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
      });

    const first = local();
    await runtime.openRelay({ name: "web" }, "127.0.0.1", 8006, first as never);
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    first.emit("error", new Error("ECONNRESET"));
    sockets[0].emit(
      "message",
      Buffer.from(JSON.stringify({ type: "error", error: "refused" })),
      false,
    );
    expect(runtime.runtimes.get("web")?.status.connected).toBe(true);

    await runtime.openRelay(
      { name: "web" },
      "127.0.0.1",
      8006,
      local() as never,
    );
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    sockets[1].emit(
      "message",
      Buffer.from(JSON.stringify({ type: "error", error: "session expired" })),
      false,
    );
    expect(runtime.runtimes.get("web")?.status).toMatchObject({
      connected: false,
      status: "ERROR",
    });
  });

  it("shows a clear status when the device is not linked or signed out", async () => {
    const unlinked = setup(null);
    await unlinked.runtime.start(
      { name: "a", mode: "dynamic", sourceHostId: 1, sourcePort: 1081 },
      0,
    );
    await vi.waitFor(() =>
      expect(unlinked.runtime.runtimes.get("a")?.status).toMatchObject({
        status: "ERROR",
        reason: expect.stringContaining("not linked"),
      }),
    );

    const signedOut = setup({ ...defaultLink, token: null });
    await signedOut.runtime.start(
      { name: "b", mode: "dynamic", sourceHostId: 1, sourcePort: 1082 },
      0,
    );
    await vi.waitFor(() =>
      expect(signedOut.runtime.runtimes.get("b")?.status).toMatchObject({
        status: "ERROR",
        reason: expect.stringContaining("signed out"),
      }),
    );
  });

  it("refuses a second tunnel on the same local address", async () => {
    const { runtime } = setup();
    await runtime.start(
      { name: "one", mode: "dynamic", sourceHostId: 1, sourcePort: 1090 },
      0,
    );
    const second = await runtime.start(
      { name: "two", mode: "dynamic", sourceHostId: 1, sourcePort: 1090 },
      1,
    );
    expect(second).toMatchObject({
      success: false,
      error: expect.stringContaining("already uses"),
    });
  });

  it("resolves the endpoint host through the server by its sync id", async () => {
    const { runtime, sockets } = setup();
    await runtime.start(
      {
        name: "synced",
        mode: "dynamic",
        sourceHostSyncId: "abc",
        sourceHostId: 1,
        sourcePort: 1095,
      },
      0,
    );
    await vi.waitFor(() => expect(sockets).toHaveLength(1));
    await vi.waitFor(() => expect(sockets[0].send).toHaveBeenCalled());
    expect(
      JSON.parse(sockets[0].send.mock.calls[0][0]).tunnelConfig.sourceHostId,
    ).toBe(9);
  });
});

describe("client tunnel connections and the request that started it", () => {
  it("handles a new connection outside the starting request", async () => {
    // Stands in for the plugin process, which keeps a request's token in
    // async context and refuses it 30 s after the request ends.
    const request = new AsyncLocalStorage<string>();
    const { runtime, sockets, getLink, incoming } = setup();
    const seen: Array<string | undefined> = [];
    getLink.mockImplementation(async () => {
      seen.push(request.getStore());
      return defaultLink as never;
    });
    const tunnel = {
      name: "outlives-request",
      mode: "local",
      sourceHostId: 7,
      sourcePort: 1080,
      endpointPort: 8080,
    };
    const local = Object.assign(new EventEmitter(), {
      destroy: vi.fn(),
      write: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
    });
    try {
      await request.run("start request", async () => {
        await runtime.start(tunnel, 0);
        await vi.waitFor(() => expect(sockets[0]?.send).toHaveBeenCalled());
        sockets[0].ready();
        await vi.waitFor(() =>
          expect(runtime.statuses()[tunnel.name]?.connected).toBe(true),
        );
        incoming()(local);
      });
      await vi.waitFor(() => expect(seen).toHaveLength(2));
      expect(seen).toEqual(["start request", undefined]);
    } finally {
      await runtime.stop(tunnel.name);
    }
  });
});

describe("client tunnel socket keepalive", () => {
  it("pings an open socket until it closes", () => {
    vi.useFakeTimers();
    try {
      const ws = Object.assign(new EventEmitter(), {
        readyState: 1,
        ping: vi.fn(),
      });
      keepSocketAlive(ws as unknown as WebSocket, 25_000);
      vi.advanceTimersByTime(50_000);
      expect(ws.ping).toHaveBeenCalledTimes(2);
      ws.emit("close");
      vi.advanceTimersByTime(50_000);
      expect(ws.ping).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes a socket whose server stopped answering", () => {
    vi.useFakeTimers();
    try {
      const ws = Object.assign(new EventEmitter(), {
        readyState: 1,
        isPaused: false,
        ping: vi.fn(),
        terminate: vi.fn(),
      });
      keepSocketAlive(ws as unknown as WebSocket, 1000);
      vi.advanceTimersByTime(2000);
      ws.emit("pong");
      vi.advanceTimersByTime(3000);
      expect(ws.terminate).not.toHaveBeenCalled();
      // A paused socket reads no pongs, so they are not counted.
      ws.isPaused = true;
      vi.advanceTimersByTime(10_000);
      expect(ws.terminate).not.toHaveBeenCalled();
      ws.isPaused = false;
      vi.advanceTimersByTime(4000);
      expect(ws.terminate).toHaveBeenCalled();
      ws.emit("close");
    } finally {
      vi.useRealTimers();
    }
  });
});
