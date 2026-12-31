import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeContext, HOST } from "./support.js";

const mocks = vi.hoisted(() => ({
  job: { update: vi.fn(), done: vi.fn(), fail: vi.fn(), stopped: vi.fn() },
  start: vi.fn(),
  reportLogin: vi.fn(),
}));
vi.mock("../../../jobs/jobs.js", () => ({ jobs: { start: mocks.start } }));
vi.mock("../../../plugins/host-status-provider.js", () => ({
  hostStatus: { reportLogin: mocks.reportLogin },
  hostStatusPort: async () => 22,
}));
vi.mock("../../../database/repositories/factory.js", () => ({}));
vi.mock("../../../hosts/connect-policy.js", () => ({}));
vi.mock("../../../plugins/ctx-probe.js", () => ({}));

const { createWakeJobs, registerRoutes } =
  await import("../../../features/wake-on-lan/routes.js");
const { WakeError } = await import("../../../features/wake-on-lan/waker.js");

const KEY = "features.wake-on-lan";
let t: ReturnType<typeof fakeContext>;
let server: http.Server;
let up = false;
let container = false;
const waker = {
  settings: vi.fn(),
  check: vi.fn(),
  send: vi.fn(),
  isUp: vi.fn(async () => up),
  beforeConnect: vi.fn(),
};

beforeEach(async () => {
  vi.clearAllMocks();
  up = false;
  container = false;
  waker.check.mockReset().mockResolvedValue({ wakeThrough: "" });
  waker.send.mockReset().mockResolvedValue(undefined);
  mocks.start.mockReturnValue(mocks.job);
  t = fakeContext();
  const app = express();
  const router = express.Router();
  registerRoutes(
    router,
    t.ctx,
    createWakeJobs(t.ctx, waker as never, {
      checkMs: 5,
      waitMs: 60,
      container: () => container,
    }),
  );
  app.use(router);
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
});
afterEach(() => new Promise((r) => server.close(r)));

async function wake(id: string | number = HOST) {
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/host/${id}/wake`, {
    method: "POST",
  });
  return { status: response.status, body: await response.json() };
}

describe("POST /host/:hostId/wake", () => {
  it("sends the packet and watches the host as a job", async () => {
    expect((await wake()).status).toBe(202);
    expect(mocks.start).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId: "user-1",
        hostIds: [HOST],
        featureId: "wake-on-lan",
        title: { key: `${KEY}.job.title`, params: { name: "NAS" } },
      }),
    );
    up = true;
    await vi.waitFor(() =>
      expect(mocks.job.done).toHaveBeenCalledWith({ key: `${KEY}.job.up` }),
    );
    expect(mocks.job.update).toHaveBeenCalledWith({
      detail: { key: `${KEY}.job.waiting` },
    });
    expect(mocks.reportLogin).toHaveBeenCalledWith(HOST, { ok: true });
    expect(t.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "wake_on_lan_send", success: true }),
    );
  });

  it("says when the host did not come up", async () => {
    await wake();
    await vi.waitFor(() =>
      expect(mocks.job.fail).toHaveBeenCalledWith({ key: `${KEY}.job.notUp` }),
    );
    expect(mocks.reportLogin).not.toHaveBeenCalled();
  });

  it("points at the container network when it could be the reason", async () => {
    container = true;
    await wake();
    await vi.waitFor(() =>
      expect(mocks.job.fail).toHaveBeenCalledWith({
        key: `${KEY}.job.notUpContainer`,
      }),
    );
  });

  it("does not blame the container when another host sends", async () => {
    container = true;
    waker.check.mockResolvedValue({ wakeThrough: "sync-relay" });
    await wake();
    await vi.waitFor(() =>
      expect(mocks.job.fail).toHaveBeenCalledWith({ key: `${KEY}.job.notUp` }),
    );
  });

  it("says why the packet could not be sent", async () => {
    waker.send.mockRejectedValueOnce(new WakeError("relayTools"));
    await wake();
    await vi.waitFor(() =>
      expect(mocks.job.fail).toHaveBeenCalledWith({
        key: `${KEY}.errors.relayTools`,
      }),
    );
    expect(t.record).toHaveBeenCalledWith(
      expect.objectContaining({ success: false }),
    );
    waker.send.mockRejectedValueOnce(new Error("boom"));
    await wake();
    await vi.waitFor(() =>
      expect(mocks.job.fail).toHaveBeenLastCalledWith({
        key: `${KEY}.errors.failed`,
      }),
    );
  });

  it("sends again instead of starting a second job", async () => {
    await wake();
    expect((await wake()).status).toBe(202);
    expect(mocks.start).toHaveBeenCalledTimes(1);
    expect(waker.send).toHaveBeenCalledTimes(2);
  });

  it("can be stopped and started over", async () => {
    await wake();
    mocks.start.mock.calls[0][0].stop();
    expect(mocks.job.stopped).toHaveBeenCalled();
    await wake();
    expect(mocks.start).toHaveBeenCalledTimes(2);
  });

  it("refuses without access, a MAC address or a real host", async () => {
    waker.check.mockRejectedValueOnce(new WakeError("noAccess"));
    expect(await wake()).toMatchObject({
      status: 403,
      body: { key: `${KEY}.errors.noAccess` },
    });
    waker.check.mockRejectedValueOnce(new WakeError("noMac"));
    expect((await wake()).status).toBe(400);
    expect((await wake("x")).status).toBe(400);
    expect((await wake(-1)).status).toBe(400);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("keeps details out of a server error", async () => {
    waker.check.mockRejectedValueOnce(new Error("secret path"));
    expect(await wake()).toEqual({
      status: 502,
      body: {
        error: "Could not wake the host",
        key: `${KEY}.errors.failed`,
      },
    });
  });
});
