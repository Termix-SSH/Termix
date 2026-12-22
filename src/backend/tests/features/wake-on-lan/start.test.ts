import express from "express";
import { expect, it, vi } from "vitest";
import { fakeContext, HOST } from "./support.js";

const mocks = vi.hoisted(() => ({
  ctx: null as unknown,
  learn: vi.fn(async (_hostId: number, _client: unknown) => {}),
}));
vi.mock("../../../features/plugin-context.js", () => ({
  pluginContextFor: () => mocks.ctx,
}));
vi.mock("../../../plugins/manage.js", () => ({
  isLinkedDesktop: async () => true,
}));
vi.mock("../../../database/repositories/factory.js", () => ({}));
vi.mock("../../../hosts/connect-policy.js", () => ({}));
vi.mock("../../../plugins/ctx-probe.js", () => ({ probeHost: vi.fn() }));
vi.mock("../../../jobs/jobs.js", () => ({ jobs: {} }));
vi.mock("../../../features/wake-on-lan/learn-mac.js", () => ({
  createMacLearner: () => mocks.learn,
}));

const { learnMacAddress, start } =
  await import("../../../features/wake-on-lan/index.js");
const { wakeOnLan } = await import("../../../features/wake-on-lan/waker.js");

it("starts, checks host settings, serves plugins and stops", async () => {
  const provided = new Map<string, Record<string, (id: number) => unknown>>();
  let validate: (values: object) => Record<string, string> = () => ({});
  let stop = () => {};
  const { ctx, state } = fakeContext();
  Object.assign(ctx, {
    registry: { provide: vi.fn() },
    services: { provide: (id: string, api: never) => provided.set(id, api) },
    disposables: { add: (fn: () => void) => (stop = fn) },
    http: { router: () => express.Router() },
  });
  Object.assign(ctx.settings, {
    onValidate: (_scope: string, fn: typeof validate) => (validate = fn),
  });
  mocks.ctx = ctx;
  await learnMacAddress(HOST, {} as never);
  expect(mocks.learn).not.toHaveBeenCalled();
  await start({} as never);

  expect(validate({ macAddress: "", broadcastAddress: "" })).toEqual({});
  expect(
    validate({ macAddress: "0123.4567.89ab", broadcastAddress: "10.0.0.255" }),
  ).toEqual({});
  expect(validate({ macAddress: "x", broadcastAddress: "y" })).toEqual({
    macAddress: "Not a MAC address",
    broadcastAddress: "Not an IPv4 address",
  });

  mocks.learn.mockRejectedValueOnce(new Error("closed"));
  await learnMacAddress(HOST, {} as never);
  expect(mocks.learn).toHaveBeenCalledTimes(1);

  // As plugins use it: the acting user's access still counts.
  const service = provided.get("wake-on-lan.send")!;
  state.user = null;
  await expect(service.wake(HOST)).rejects.toThrow("need access");
  await expect(service.shutdown(HOST)).rejects.toThrow("shut hosts down");

  expect(wakeOnLan()).not.toBeNull();
  stop();
  expect(wakeOnLan()).toBeNull();
});
