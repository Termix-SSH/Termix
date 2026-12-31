import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeContext, HOST, MAC, RELAY, USER } from "./support.js";

const mocks = vi.hoisted(() => ({
  policy: { refuse: false },
  findHostIdBySyncId: vi.fn(async (syncId: string) =>
    syncId === "sync-relay" ? 9 : null,
  ),
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostResolutionRepository: () => ({
    findHostIdBySyncId: mocks.findHostIdBySyncId,
  }),
}));
vi.mock("../../../hosts/connect-policy.js", () => ({
  probeAllowedHostIds: async (_user: string, ids: number[]) =>
    new Set(mocks.policy.refuse ? [] : ids),
}));
vi.mock("../../../plugins/ctx-probe.js", () => ({ probeHost: vi.fn() }));

const { buildMagicPacket } =
  await import("../../../features/wake-on-lan/magic-packet.js");
const { createWaker, setWakeOnLan, WAIT_MS, wakeOnLan } =
  await import("../../../features/wake-on-lan/waker.js");

let t: ReturnType<typeof fakeContext>;
let now: number;
let up: boolean;
const send = vi.fn(async () => {});
const probe = vi.fn(async () => up);
let networks: string[];
const waker = () =>
  createWaker(t.ctx, {
    sendPacket: send,
    probe,
    now: () => now,
    broadcasts: () => networks,
  });

beforeEach(() => {
  t = fakeContext();
  now = 1_000_000;
  up = false;
  networks = [];
  mocks.policy.refuse = false;
  send.mockReset().mockResolvedValue(undefined);
  probe.mockClear();
});

const fails = (promise: Promise<unknown>, code: string) =>
  expect(promise).rejects.toMatchObject({
    code,
    key: `features.wake-on-lan.errors.${code}`,
  });

describe("sending from the Termix server", () => {
  it("goes to everyone on port 9 unless the host says otherwise", async () => {
    await waker().send(HOST);
    expect(send).toHaveBeenLastCalledWith(
      buildMagicPacket(MAC),
      "255.255.255.255",
      9,
    );
    t.settings.set(HOST, {
      macAddress: MAC,
      broadcastAddress: "10.0.0.255",
      port: 7,
    });
    await waker().send(HOST);
    expect(send).toHaveBeenLastCalledWith(
      buildMagicPacket(MAC),
      "10.0.0.255",
      7,
    );
    expect(t.exec).not.toHaveBeenCalled();
  });

  it("goes out of every network card when no address is set", async () => {
    networks = ["192.168.1.255", "10.0.3.255"];
    send.mockRejectedValueOnce(new Error("no route"));
    await waker().send(HOST);
    expect(send.mock.calls.map((call) => call.slice(1))).toEqual([
      ["255.255.255.255", 9],
      ["192.168.1.255", 9],
      ["10.0.3.255", 9],
    ]);
  });

  it("only uses the address set on the host", async () => {
    networks = ["192.168.1.255"];
    t.settings.set(HOST, { macAddress: MAC, broadcastAddress: "10.0.0.255" });
    await waker().send(HOST);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("fails when no card could send it", async () => {
    networks = ["192.168.1.255"];
    send.mockRejectedValue(new Error("no route"));
    await fails(waker().send(HOST), "failed");
  });

  it("keeps the SecureON password saved in the old plugin", async () => {
    t.state.device = { hostId: HOST, secureOnSealed: "sealed:abcdef" };
    await waker().send(HOST);
    expect(send.mock.calls[0]).toEqual([
      buildMagicPacket(MAC, "abcdef"),
      "255.255.255.255",
      9,
    ]);
  });

  it("sends without a SecureON password it can't open any more", async () => {
    t.state.device = { hostId: HOST, secureOnSealed: "sealed:abcdef" };
    vi.spyOn(t.ctx.secrets, "unseal").mockResolvedValue(null);
    await waker().send(HOST);
    expect(send.mock.calls[0]).toEqual([
      buildMagicPacket(MAC),
      "255.255.255.255",
      9,
    ]);
    expect(t.ctx.log.warn).toHaveBeenCalled();
  });

  it("says when the packet can't leave", async () => {
    send.mockRejectedValue(new Error("EPERM"));
    await fails(waker().send(HOST), "failed");
  });
});

describe("who may wake a host", () => {
  it("needs a MAC address", async () => {
    t.settings.set(HOST, {});
    await fails(waker().send(HOST), "noMac");
  });

  it("needs connect access, a user and the connect policy", async () => {
    t.access.set(HOST, "none");
    await fails(waker().send(HOST), "noAccess");
    t.access.set(HOST, "connect");
    await waker().send(HOST);
    mocks.policy.refuse = true;
    await fails(waker().send(HOST), "noAccess");
    mocks.policy.refuse = false;
    t.state.user = null;
    await fails(waker().send(HOST), "noAccess");
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("sending through another host", () => {
  beforeEach(() => {
    t.settings.set(HOST, { macAddress: MAC, wakeThrough: "sync-relay" });
  });

  it("runs the script there and nothing here", async () => {
    await waker().send(HOST);
    const [host, command, options] = t.exec.mock.calls[0];
    expect(host).toBe(RELAY);
    expect(command).toBe("sh -s");
    expect(options.stdin).toContain(buildMagicPacket(MAC).toString("base64"));
    expect(send).not.toHaveBeenCalled();
  });

  it("needs access to that host too", async () => {
    t.access.set(RELAY, "none");
    await fails(waker().send(HOST), "relayGone");
    expect(t.exec).not.toHaveBeenCalled();
  });

  it("says when it is gone, unreachable or can't send", async () => {
    t.state.relay = { code: 4, stdout: "", stderr: "" };
    await fails(waker().send(HOST), "relayTools");
    t.state.relay = { code: 1, stdout: "", stderr: "Network is unreachable" };
    await fails(waker().send(HOST), "relayFailed");
    t.exec.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    await fails(waker().send(HOST), "relayFailed");
    t.settings.set(HOST, { macAddress: MAC, wakeThrough: "sync-gone" });
    await fails(waker().send(HOST), "relayGone");
  });
});

describe("waking before a connection", () => {
  beforeEach(() => {
    t.settings.set(HOST, { macAddress: MAC, wakeOnConnect: true });
  });

  it("does nothing for a host that did not ask for it", async () => {
    t.settings.set(HOST, { macAddress: MAC });
    expect(await waker().beforeConnect(HOST)).toEqual({ waking: false });
    t.settings.set(HOST, { wakeOnConnect: true });
    expect(await waker().beforeConnect(HOST)).toEqual({ waking: false });
    expect(probe).not.toHaveBeenCalled();
  });

  it("does nothing without the permission or when the host is up", async () => {
    t.state.maySend = false;
    expect(await waker().beforeConnect(HOST)).toEqual({ waking: false });
    t.state.maySend = true;
    up = true;
    expect(await waker().beforeConnect(HOST, { port: 3389 })).toEqual({
      waking: false,
    });
    expect(probe).toHaveBeenCalledWith(HOST, { port: 3389, timeoutMs: 3000 });
    expect(send).not.toHaveBeenCalled();
  });

  it("sends once and waits until the port answers", async () => {
    const w = waker();
    expect(await w.beforeConnect(HOST, { port: 22 })).toEqual({
      waking: true,
      sent: true,
    });
    now += 3000;
    expect(await w.beforeConnect(HOST, { port: 22 })).toEqual({ waking: true });
    up = true;
    now += 3000;
    expect(await w.beforeConnect(HOST, { port: 22 })).toEqual({
      waking: false,
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("gives up after a while, and retries right after just connect", async () => {
    const w = waker();
    let step = await w.beforeConnect(HOST);
    const start = now;
    while (step.waking) {
      now += 10_000;
      step = await w.beforeConnect(HOST);
    }
    expect(step.problem).toBe("The host did not come up");
    expect(now - start).toBe(WAIT_MS);
    now += 30_000;
    expect(await w.beforeConnect(HOST)).toEqual({ waking: false });
    expect(send).toHaveBeenCalledTimes(1);
    now += 10 * 60_000;
    expect(await w.beforeConnect(HOST)).toEqual({ waking: true, sent: true });
  });

  it("starts over for a client that went away", async () => {
    const w = waker();
    await w.beforeConnect(HOST);
    now += 60_000;
    expect(await w.beforeConnect(HOST)).toEqual({ waking: true, sent: true });
  });

  it("only sends when it can't see the host's port", async () => {
    expect(await waker().beforeConnect(HOST, { checkable: false })).toEqual({
      waking: false,
      sent: true,
    });
    expect(probe).not.toHaveBeenCalled();
  });

  it("goes on to connect when the packet can't be sent", async () => {
    t.settings.set(HOST, {
      macAddress: MAC,
      wakeOnConnect: true,
      wakeThrough: "sync-gone",
    });
    const step = await waker().beforeConnect(HOST);
    expect(step.waking).toBe(false);
    expect(step.problem).toContain("is gone");
  });
});

it("treats a failed port check as off", async () => {
  probe.mockRejectedValueOnce(new Error("no access"));
  expect(await waker().isUp(HOST, 22)).toBe(false);
});

it("hands out the running sender", () => {
  expect(wakeOnLan()).toBeNull();
  const w = waker();
  setWakeOnLan(w);
  expect(wakeOnLan()).toBe(w);
  setWakeOnLan(null);
  expect(t.ctx.currentActor()).toBe(USER);
});
