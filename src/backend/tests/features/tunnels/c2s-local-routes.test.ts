import { EventEmitter } from "node:events";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const runtime = vi.hoisted(() => ({
  statuses: vi.fn(() => ({ a: { connected: true } })),
  start: vi.fn(),
  test: vi.fn(),
  stop: vi.fn(),
  stopAll: vi.fn(),
  startAutoStart: vi.fn(),
  ownsListener: vi.fn(),
  deps: undefined as undefined | Record<string, (...args: never[]) => unknown>,
}));
const config = vi.hoisted(() => ({
  read: vi.fn(async () => ({ tunnels: [] })),
  save: vi.fn(async () => ({ success: true })),
}));

vi.mock("../../../features/tunnels/c2s-local/runtime.js", () => ({
  createC2SRuntime: (deps: Record<string, (...args: never[]) => unknown>) => {
    runtime.deps = deps;
    return runtime;
  },
  checkLocalPortAvailable: async (host: string, port: number) => ({
    available: true,
    host,
    port,
  }),
}));
vi.mock("../../../features/tunnels/c2s-local/config-store.js", () => ({
  createConfigStore: () => config,
}));

import { registerC2SLocal } from "../../../features/tunnels/c2s-local/local.js";

class Window extends EventEmitter {
  readyState = 1;
  sent: Array<Record<string, unknown>> = [];
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
    this.emit("close");
  }
}

function setup(options: { available?: boolean; infoFails?: boolean } = {}) {
  let events: ((connection: { socket: unknown }) => void) | undefined;
  const disposers: Array<() => void> = [];
  const ctx = {
    log: { warn: vi.fn(), debug: vi.fn() },
    desktop: {
      local: {
        available: async () => options.available ?? true,
        info: async () => {
          if (options.infoFails) throw new Error("no folder");
          return { userDataDir: "/data", link: { serverUrl: "http://s" } };
        },
        fs: {},
        linkJson: vi.fn(async () => ({ ok: true })),
      },
    },
    disposables: { add: (fn: () => void) => disposers.push(fn) },
    ws: {
      route: (_path: string, handler: typeof events) => {
        events = handler;
      },
    },
  };
  const router = express.Router();
  const app = express();
  app.use(express.json());
  app.use(router);
  return {
    ctx,
    router,
    app,
    connect: (socket: Window) => events?.({ socket }),
    dispose: () => disposers.forEach((fn) => fn()),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("client tunnel routes on the desktop", () => {
  it("stays off outside the desktop or without its data folder", async () => {
    const web = setup({ available: false });
    expect(await registerC2SLocal(web.ctx as never, web.router)).toBeNull();
    const broken = setup({ infoFails: true });
    expect(
      await registerC2SLocal(broken.ctx as never, broken.router),
    ).toBeNull();
    expect(broken.ctx.log.warn.mock.calls[0][0]).toContain("no folder");
  });

  it("serves config, ports, statuses and the preset name", async () => {
    const s = setup();
    expect(await registerC2SLocal(s.ctx as never, s.router)).toEqual({
      runtime,
    });
    expect((await request(s.app).get("/c2s-local/config")).body).toEqual({
      tunnels: [],
    });
    await request(s.app)
      .put("/c2s-local/config")
      .send({ tunnels: [1] });
    expect(config.save).toHaveBeenCalledWith(
      { tunnels: [1] },
      runtime.ownsListener,
    );
    expect(
      (await request(s.app).get("/c2s-local/port-available?host=&port=1")).body,
    ).toMatchObject({ available: false });
    expect(
      (
        await request(s.app).get(
          "/c2s-local/port-available?host=127.0.0.1&port=8080",
        )
      ).body,
    ).toEqual({ available: true, host: "127.0.0.1", port: 8080 });
    expect((await request(s.app).get("/c2s-local/statuses")).body).toEqual({
      a: { connected: true },
    });
    const name = (await request(s.app).get("/c2s-local/preset-default-name"))
      .body.name;
    expect(name).toMatch(/^\[\d{4}-\d{2}-\d{2}\] /);
  });

  it("starts, tests and stops tunnels and turns errors into answers", async () => {
    const s = setup();
    await registerC2SLocal(s.ctx as never, s.router);
    runtime.start.mockResolvedValueOnce({ success: true, tunnelName: "a" });
    expect(
      (
        await request(s.app)
          .post("/c2s-local/start")
          .send({ tunnel: { name: "a" }, index: "2" })
      ).body,
    ).toEqual({ success: true, tunnelName: "a" });
    expect(runtime.start).toHaveBeenCalledWith({ name: "a" }, 2);
    runtime.test.mockRejectedValueOnce(new Error("no route"));
    expect(
      (await request(s.app).post("/c2s-local/test").send({})).body,
    ).toMatchObject({ success: false, error: "no route" });
    runtime.stop.mockResolvedValueOnce({ success: true });
    await request(s.app).post("/c2s-local/stop").send({ tunnelName: "a" });
    expect(runtime.stop).toHaveBeenCalledWith("a");

    runtime.startAutoStart.mockResolvedValueOnce({ success: true, started: 1 });
    expect(
      (await request(s.app).post("/c2s-local/autostart")).body,
    ).toMatchObject({ started: 1 });
    runtime.startAutoStart.mockRejectedValueOnce("down");
    expect((await request(s.app).post("/c2s-local/autostart")).body).toEqual({
      success: false,
      started: 0,
      errors: ["down"],
    });
    expect(
      (
        await request(s.app)
          .post("/c2s-local/auth-answer")
          .send({ id: "x", answer: "1" })
      ).body,
    ).toEqual({ accepted: false });
  });

  it("sends statuses to every window and passes link calls through", async () => {
    const s = setup();
    await registerC2SLocal(s.ctx as never, s.router);
    const one = new Window();
    const two = new Window();
    s.connect(one);
    s.connect(two);
    expect(one.sent[0]).toMatchObject({ type: "statuses" });
    runtime.deps?.onStatuses?.({ b: 1 } as never);
    expect(two.sent.at(-1)).toEqual({ type: "statuses", statuses: { b: 1 } });
    expect(await runtime.deps?.getLink?.()).toEqual({ serverUrl: "http://s" });
    await runtime.deps?.linkJson?.("/x" as never);
    expect(s.ctx.desktop.local.linkJson).toHaveBeenCalledWith("/x");
    runtime.deps?.log?.("plain" as never);
    runtime.deps?.log?.("with" as never, { a: 1 } as never);
    expect(s.ctx.log.debug).toHaveBeenCalledWith('with {"a":1}');
    two.close();
    s.dispose();
    expect(runtime.stopAll).toHaveBeenCalled();
    expect(one.readyState).toBe(3);
  });
});
