import { spawnSync } from "node:child_process";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeContext, HOST, MAC } from "./support.js";

const mocks = vi.hoisted(() => ({
  runExec: vi.fn(),
  touch: vi.fn(),
  lock: null as object | null,
}));
vi.mock("../../../hosts/connect/run-exec.js", () => ({
  runExec: mocks.runExec,
}));
vi.mock("../../../database/routes/host-plugin-settings.js", () => ({
  touchHost: mocks.touch,
}));
vi.mock("../../../hosts/locks.js", () => ({ hostLock: () => mocks.lock }));

const { createMacLearner, pickMac, POSIX_SCRIPT } =
  await import("../../../features/wake-on-lan/learn-mac.js");

let t: ReturnType<typeof fakeContext>;
const linux = { _remoteVer: "OpenSSH_9.6p1 Debian-3" };
const waker = () => ({ settings: async (id: number) => t.settings.get(id) });
const learner = () => createMacLearner(t.ctx, waker() as never);

beforeEach(() => {
  t = fakeContext();
  t.settings.set(HOST, {});
  mocks.lock = null;
  mocks.touch.mockReset();
  mocks.runExec.mockReset().mockResolvedValue({ stdout: `${MAC}\n` });
});

it("picks the first address of a real card", () => {
  expect(
    pickMac("\n00:00:00:00:00:00\n02:42:ac:11:00:02\nAC-DE-48-00-11-22\r\n"),
  ).toBe("ac:de:48:00:11:22");
  expect(pickMac("52:54:00:12:34:56")).toBeNull();
  expect(pickMac("")).toBeNull();
});

describe("a host someone opened a terminal on", () => {
  it("gets its MAC address filled in", async () => {
    mocks.runExec.mockResolvedValue({ stdout: "00:23:45:67:89:ab" });
    await learner()(HOST, linux as never);
    expect(mocks.runExec.mock.calls[0][1]).toBe("sh -s");
    expect(t.settings.get(HOST)).toEqual({ macAddress: "00:23:45:67:89:ab" });
    expect(mocks.touch).toHaveBeenCalledWith(HOST);
  });

  it("is asked over Tailscale SSH too", async () => {
    mocks.runExec.mockResolvedValue({ stdout: "00:23:45:67:89:ab" });
    await learner()(HOST, { _remoteVer: "Tailscale" } as never);
    expect(t.settings.get(HOST)).toEqual({ macAddress: "00:23:45:67:89:ab" });
  });

  it("asks Windows in its own way", async () => {
    mocks.runExec.mockResolvedValue({ stdout: "00-23-45-67-89-AB\r\n" });
    await learner()(HOST, { _remoteVer: "OpenSSH_for_Windows_9.5" } as never);
    // Encoded, or a PowerShell login shell fills in $_ before it runs.
    const command = mocks.runExec.mock.calls[0][1] as string;
    const encoded = command.match(
      /^powershell -NoProfile -NonInteractive -EncodedCommand ([A-Za-z0-9+/=]+)$/,
    );
    expect(encoded).not.toBeNull();
    expect(Buffer.from(encoded![1], "base64").toString("utf16le")).toContain(
      "$_.RouteMetric + $_.InterfaceMetric",
    );
    expect(t.settings.get(HOST)).toEqual({ macAddress: "00:23:45:67:89:ab" });
  });

  it("is asked once", async () => {
    mocks.runExec.mockResolvedValue({ stdout: "" });
    const learn = learner();
    await learn(HOST, linux as never);
    await learn(HOST, linux as never);
    expect(mocks.runExec).toHaveBeenCalledTimes(1);
    expect(t.settings.get(HOST)).toEqual({});
  });

  it("is left alone when it has one, is locked, shared or no plain server", async () => {
    const learn = learner();
    await learn(HOST, { _remoteVer: "Cisco-1.25" } as never);
    await learn(HOST, {} as never);
    t.access.set(HOST, "connect");
    await learn(HOST, linux as never);
    t.access.delete(HOST);
    mocks.lock = {};
    await learn(HOST, linux as never);
    mocks.lock = null;
    t.settings.set(HOST, { macAddress: MAC });
    await learn(HOST, linux as never);
    expect(mocks.runExec).not.toHaveBeenCalled();
  });
});

it.skipIf(process.platform !== "linux")("reads this machine's cards", () => {
  const result = spawnSync("sh", ["-s"], {
    input: POSIX_SCRIPT,
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  for (const line of result.stdout.split("\n").filter(Boolean))
    expect(line).toMatch(/^([0-9a-f]{2}:)+[0-9a-f]{2}$/);
});
