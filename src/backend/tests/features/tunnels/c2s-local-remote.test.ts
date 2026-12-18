import { EventEmitter } from "node:events";
import net from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { startRemote } from "../../../features/tunnels/c2s-local/remote.js";
import type { Runtime } from "../../../features/tunnels/c2s-local/runtime.js";

class FakeSocket extends EventEmitter {
  readyState: number = WebSocket.OPEN;
  bufferedAmount = 0;
  sent: Array<Record<string, unknown>> = [];
  closed = false;
  send(text: string, done?: (error?: Error) => void) {
    this.sent.push(JSON.parse(text));
    done?.();
  }
  close() {
    this.closed = true;
  }
  pause() {}
  resume() {}
  reply(message: unknown) {
    this.emit("message", Buffer.from(JSON.stringify(message)), false);
  }
}

let echo: net.Server;
let port = 0;
const received: string[] = [];

beforeAll(async () => {
  echo = net.createServer((socket) => {
    socket.on("data", (chunk) => {
      received.push(chunk.toString());
      socket.write(`echo:${chunk}`);
    });
  });
  await new Promise<void>((resolve) => echo.listen(0, "127.0.0.1", resolve));
  port = (echo.address() as net.AddressInfo).port;
});

afterAll(() => {
  echo.close();
});

function context() {
  const ws = new FakeSocket();
  const runtimes = new Map<string, Runtime>();
  const ctx = {
    runtimes,
    netImpl: net,
    log: vi.fn(),
    emit: vi.fn(),
    setStatus: vi.fn(),
    setError: vi.fn(),
    openSocket: vi.fn(async () => ({
      ws: ws as unknown as WebSocket,
      url: "ws://relay",
    })),
  };
  return { ws, runtimes, ctx };
}

const tunnel = (extra: Record<string, unknown> = {}) => ({
  name: "back",
  sourceHostId: 3,
  sourcePort: 9000,
  endpointPort: port,
  ...extra,
});

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check()).toBe(true);
}

describe("client remote tunnel", () => {
  it("checks the host and both ports first", async () => {
    const { ctx } = context();
    expect(await startRemote(ctx, tunnel({ sourceHostId: 0 }))).toMatchObject({
      error: "Endpoint SSH host is required",
    });
    expect(await startRemote(ctx, tunnel({ sourcePort: 70000 }))).toMatchObject(
      { error: "Invalid remote port" },
    );
    expect(await startRemote(ctx, tunnel({ endpointPort: 0 }))).toMatchObject({
      error: "Invalid local port",
    });
    const closed = net.createServer();
    await new Promise<void>((resolve) =>
      closed.listen(0, "127.0.0.1", resolve),
    );
    const deadPort = (closed.address() as net.AddressInfo).port;
    closed.close();
    const result = await startRemote(ctx, tunnel({ endpointPort: deadPort }));
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/is not reachable/);
    expect(ctx.openSocket).not.toHaveBeenCalled();
  });

  it("relays streams to the local target until the relay closes", async () => {
    const { ws, runtimes, ctx } = context();
    const started = startRemote(ctx, tunnel());
    await until(() => runtimes.has("back"));
    expect(await startRemote(ctx, tunnel())).toEqual({
      success: true,
      tunnelName: "back",
    });
    expect(
      await startRemote(ctx, tunnel({ name: "other", sourcePort: 9000 })),
    ).toMatchObject({ error: expect.stringContaining("already uses") });

    ws.emit("open");
    expect(ws.sent[0]).toMatchObject({ type: "open" });
    ws.emit("message", Buffer.from("binary"), true);
    ws.reply({ type: "ready" });
    expect(await started).toEqual({ success: true, tunnelName: "back" });
    expect(ctx.setStatus).toHaveBeenCalledWith("back", {
      connected: true,
      status: "CONNECTED",
    });

    ws.reply({ type: "connection", streamId: "s1" });
    ws.reply({
      type: "data",
      streamId: "s1",
      data: Buffer.from("ping").toString("base64"),
    });
    await until(() => ws.sent.some((m) => m.type === "data"));
    const data = ws.sent.find((m) => m.type === "data");
    expect(Buffer.from(String(data?.data), "base64").toString()).toBe(
      "echo:ping",
    );
    expect(received).toContain("ping");

    ws.reply({ type: "data", streamId: "missing", data: "eA==" });
    ws.reply({ type: "close", streamId: "s1" });
    ws.reply({ type: "close", streamId: "missing" });
    await until(() => ws.sent.some((m) => m.type === "close"));

    ws.emit("close");
    expect(runtimes.has("back")).toBe(false);
    expect(ws.closed).toBe(true);
  });

  it("reports a stream that cannot reach the local target", async () => {
    const { ws, ctx } = context();
    const fakeNet = {
      createConnection: () => {
        const socket = new net.Socket();
        setTimeout(() => socket.emit("error", new Error("refused")), 5);
        return socket;
      },
    };
    const started = startRemote({ ...ctx, netImpl: fakeNet }, tunnel());
    await until(() => ctx.openSocket.mock.calls.length > 0);
    ws.reply({ type: "ready" });
    await started;
    ws.reply({ type: "connection", streamId: "s2" });
    await until(() =>
      ws.sent.some((m) => m.type === "close" && m.error === "refused"),
    );
  });

  it("fails on a relay error, bad json, or a socket error", async () => {
    const rejected = context();
    const first = startRemote(rejected.ctx, tunnel());
    await until(() => rejected.runtimes.has("back"));
    rejected.ws.reply({ type: "error", error: "port in use" });
    expect(await first).toMatchObject({ success: false, error: "port in use" });
    expect(rejected.runtimes.has("back")).toBe(false);

    const garbled = context();
    const second = startRemote(garbled.ctx, tunnel());
    await until(() => garbled.runtimes.has("back"));
    garbled.ws.emit("message", Buffer.from("{nope"), false);
    expect((await second).success).toBe(false);
    expect(garbled.ctx.setError).toHaveBeenCalled();

    const broken = context();
    const third = startRemote(broken.ctx, tunnel());
    await until(() => broken.runtimes.has("back"));
    broken.ws.emit("error", new Error("reset"));
    expect(await third).toMatchObject({ success: false, error: "reset" });
    expect(broken.runtimes.has("back")).toBe(false);
  });
});
