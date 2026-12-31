import { createServer, type Server, type Socket } from "node:net";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { CheckPlan, CheckStop } from "../../../hosts/check/plan.js";
import type { CheckRun, PortResult } from "../../../../types/host-check.js";

const mocks = vi.hoisted(() => ({
  ping: vi.fn(),
  lookup: vi.fn(),
  acquire: vi.fn(),
  acquireOpen: vi.fn(),
}));
vi.mock("../../../hosts/check/ping.js", () => ({ ping: mocks.ping }));
vi.mock("node:dns/promises", async (real) => {
  const actual = await real<typeof import("node:dns/promises")>();
  return { ...actual, default: { ...actual, lookup: mocks.lookup } };
});
vi.mock("../../../hosts/jump-chain-pool.js", () => ({
  jumpChainPool: { acquire: mocks.acquire, acquireOpen: mocks.acquireOpen },
}));

const { readCheck, startCheck, stopCheck } =
  await import("../../../hosts/check/runs.js");

const servers: Server[] = [];
const sockets = new Set<Socket>();
const ports: Record<string, number> = {};
/** Everything a check wrote to the servers. */
let sent = "";
let opened = 0;

async function listen(name: string, handle: (socket: Socket) => void) {
  const server = createServer((socket) => {
    opened++;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.on("data", (data) => (sent += data.toString("latin1")));
    handle(socket);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  ports[name] = (server.address() as { port: number }).port;
}

beforeAll(async () => {
  await listen("ssh", (s) => s.write("SSH-2.0-OpenSSH_9.9\r\n"));
  await listen("eager", (s) => {
    s.once("data", () => s.end("HTTP/1.1 400 Bad Request\r\n\r\n"));
  });
  await listen("patient", (s) => {
    s.on("data", (data) => {
      if (data.includes("\r\n\r\n")) s.end("HTTP/1.0 200 OK\r\n\r\n");
    });
  });
  await listen("silent", () => {});
  await listen("gone", () => {});
  await new Promise((done) => servers.pop()!.close(done));
});

afterAll(() => {
  for (const socket of sockets) socket.destroy();
  for (const server of servers) server.close();
});

let user = 0;
beforeEach(() => {
  user++;
  sent = "";
  opened = 0;
  mocks.ping.mockReset().mockResolvedValue({ state: "reply", ms: 1.5 });
  mocks.lookup.mockReset();
  mocks.acquire.mockReset();
  mocks.acquireOpen.mockReset().mockReturnValue(null);
});
afterEach(() => vi.useRealTimers());

const stop = (over: Partial<CheckStop> = {}): CheckStop => ({
  target: "host",
  host: "127.0.0.1",
  visible: true,
  ports: [{ protocol: "ssh", port: ports.ssh }],
  ...over,
});
const planned = (over: Partial<CheckPlan> = {}): CheckPlan => ({
  protocol: "ssh",
  hidden: false,
  knock: false,
  noPorts: false,
  jumpMissing: false,
  direct: [stop()],
  behind: null,
  ...over,
});
const begin = (plan: CheckPlan, part: "base" | "through" | "path" = "base") =>
  startCheck(`u${user}`, 1, part, plan);
const ended = async (view: CheckRun) => {
  await vi.waitFor(() => expect(view.state).not.toBe("running"), {
    timeout: 20000,
  });
  return view;
};
const run = (plan: CheckPlan, part?: "base" | "through" | "path") =>
  ended(begin(plan, part));
const portOf = (view: CheckRun) =>
  view.results.find((result) => result.kind === "port") as PortResult;
const onPort = (name: string, protocol: "ssh" | "rdp" = "ssh") =>
  planned({ direct: [stop({ ports: [{ protocol, port: ports[name] }] })] });

describe("a check from here", () => {
  it("shows the address, three times and what answered", async () => {
    const view = await run(planned());
    expect(view).toMatchObject({
      state: "done",
      verdict: { code: "fine" },
      canTrace: true,
      results: [
        { kind: "name", state: "address", addresses: ["127.0.0.1"] },
        {
          kind: "port",
          state: "open",
          answer: { protocol: "ssh", banner: "SSH-2.0-OpenSSH_9.9" },
        },
        { kind: "ping", state: "reply", ms: 1.5 },
      ],
    });
    expect(portOf(view).tries).toHaveLength(3);
    expect(portOf(view).tries).not.toContain(null);
  });

  it("sends an SSH server nothing at all, so no login", async () => {
    await run(planned());
    expect(opened).toBe(3);
    expect(sent).toBe("");
  });

  it("says refused for a closed port", async () => {
    const view = await run(onPort("gone"));
    expect(portOf(view)).toMatchObject({
      state: "refused",
      tries: [null, null, null],
      answer: null,
    });
    expect(view.verdict).toMatchObject({ code: "refused", port: ports.gone });
  });

  it.each(["eager", "patient"])(
    "finds a web server that is %s behind the SSH port",
    async (name) => {
      const view = await run(onPort(name));
      expect(portOf(view).answer).toMatchObject({ web: true });
      expect(view.verdict).toMatchObject({
        code: "wrongService",
        found: "web",
      });
    },
    20000,
  );

  it("notices a port that opens and stays quiet", async () => {
    const view = await run(onPort("silent"));
    expect(view.verdict).toMatchObject({ code: "silent" });
  }, 20000);

  it("does not mind a host that does not answer a ping", async () => {
    mocks.ping.mockResolvedValue({ state: "none" });
    expect((await run(planned())).verdict).toMatchObject({ code: "fine" });
  });

  it.each([
    ["ENOTFOUND", "unknown", "nameUnknown"],
    ["EAI_AGAIN", "noAnswer", "nameServer"],
  ])("reads %s from the name lookup", async (code, state, verdict) => {
    mocks.lookup.mockRejectedValue(Object.assign(new Error(code), { code }));
    const view = await run(planned({ direct: [stop({ host: "nosuch.lan" })] }));
    expect(view.results).toMatchObject([
      { kind: "name", state, name: "nosuch.lan" },
    ]);
    expect(view.verdict).toMatchObject({ code: verdict });
    expect(mocks.ping).not.toHaveBeenCalled();
  });

  it("dials and pings the address that was looked up", async () => {
    mocks.lookup.mockResolvedValue([
      { address: "::1", family: 6 },
      { address: "127.0.0.1", family: 4 },
    ]);
    const view = await run(planned({ direct: [stop({ host: "-f" })] }));
    expect(view.results[0]).toMatchObject({
      state: "found",
      addresses: ["::1", "127.0.0.1"],
    });
    expect(mocks.ping.mock.calls.map(([address]) => address)).toEqual([
      "127.0.0.1",
    ]);
  });

  it("notices a name without an address of the family the host wants", async () => {
    mocks.lookup.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    const view = await run(
      planned({ direct: [stop({ host: "web.lan", family: "ipv6" })] }),
    );
    expect(view.verdict).toMatchObject({ code: "nameFamily" });
  });

  it("gives no address, name or banner to someone who may only connect", async () => {
    mocks.lookup.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    const view = await run(
      planned({
        hidden: true,
        direct: [stop({ host: "secret.lan", visible: false })],
      }),
    );
    expect(view).toMatchObject({ hidden: true, canTrace: false });
    expect(view.verdict).toMatchObject({ code: "fine" });
    expect(JSON.stringify(view)).not.toMatch(/127\.0\.0\.1|secret|OpenSSH/);
  });
});

describe("behind jump hosts", () => {
  const behind = (host: string) => ({
    direct: [stop({ target: "jump" })],
    behind: {
      jumpHosts: [{ hostId: 2 }],
      ownerId: "owner",
      stop: stop({ host, ports: [{ protocol: "ssh", port: 22 }] }),
    },
  });
  const chain = (answer: Error) => {
    const lease = {
      client: {
        forwardOut: vi.fn((_from, _port, _host, _to, done) => done(answer)),
      },
      release: vi.fn(),
    };
    return lease;
  };

  it("signs in nowhere and offers to go on", async () => {
    const view = await run(planned(behind("inner.lan")));
    expect(view).toMatchObject({
      canGoThrough: true,
      verdict: { code: "jumpFine", target: "jump" },
    });
    expect(mocks.acquire).not.toHaveBeenCalled();
  });

  it("uses a connection that is open already", async () => {
    const lease = chain(new Error("Connection refused"));
    mocks.acquireOpen.mockReturnValue(lease);
    const view = await run(planned(behind("inner.lan")));
    expect(view).toMatchObject({
      canGoThrough: false,
      verdict: { code: "refused", target: "host" },
    });
    expect(lease.client.forwardOut.mock.calls[0]).toContain("inner.lan");
    expect(lease.release).toHaveBeenCalled();
    expect(mocks.acquire).not.toHaveBeenCalled();
  });

  it.each([
    [new Error("Name or service not known"), "nameUnknown"],
    [new Error("No route to host"), "unreachable"],
    [Object.assign(new Error("no"), { reason: 1 }), "jumpForwarding"],
  ])("reads %s from the jump host", async (error, code) => {
    mocks.acquire.mockResolvedValue(chain(error));
    const view = await run(planned(behind("inner.lan")), "through");
    expect(view.verdict).toMatchObject({ code });
    expect(mocks.acquire).toHaveBeenCalledWith([{ hostId: 2 }], "owner");
  });

  it("says when the sign in to the jump host failed", async () => {
    mocks.acquire.mockRejectedValue(new Error("bad password"));
    const view = await run(planned(behind("inner.lan")), "through");
    expect(view.verdict).toMatchObject({ code: "jumpLogin" });
  });

  it("stops at a jump host that is down", async () => {
    const plan = planned(behind("inner.lan"));
    plan.direct[0].ports = [{ protocol: "ssh", port: ports.gone }];
    const view = await run(plan);
    expect(view.canGoThrough).toBe(false);
    expect(view.verdict).toMatchObject({ code: "refused", target: "jump" });
  });
});

describe("the path", () => {
  it("lists the stops and ends at the host", async () => {
    mocks.ping
      .mockResolvedValueOnce({ state: "stop", address: "10.0.0.1" })
      .mockResolvedValueOnce({ state: "none" });
    const view = await run(planned(), "path");
    expect(view.results).toEqual([
      {
        kind: "path",
        target: "host",
        state: "reached",
        hops: ["10.0.0.1", null, "127.0.0.1"],
      },
    ]);
    expect(mocks.ping.mock.calls.map(([, options]) => options.hops)).toEqual([
      1, 2, 3,
    ]);
  });

  it("gives up after 20 stops", async () => {
    mocks.ping.mockResolvedValue({ state: "none" });
    const view = await run(planned(), "path");
    expect(view.results).toMatchObject([{ state: "lost" }]);
    expect(mocks.ping).toHaveBeenCalledTimes(20);
  });

  it("is left out where ping can't run", async () => {
    mocks.ping.mockResolvedValue({ state: "unavailable" });
    const view = await run(planned(), "path");
    expect(view.results).toMatchObject([{ state: "unavailable", hops: [] }]);
  });
});

describe("stopping", () => {
  it("ends at once and closes what was open", async () => {
    const view = begin(onPort("silent"));
    await vi.waitFor(() => expect(sockets.size).toBeGreaterThan(0));
    expect(stopCheck(`u${user}`, 1, view.id)).toBe(true);
    await ended(view);
    expect(view.state).toBe("stopped");
    expect(mocks.ping.mock.calls[0][1].signal.aborted).toBe(true);
    await vi.waitFor(() => expect(sockets.size).toBe(0), { timeout: 2000 });
    const before = opened;
    await new Promise((done) => setTimeout(done, 200));
    expect(opened).toBe(before);
  });

  it("keeps one per person, only for that person and host", async () => {
    const first = begin(onPort("silent"));
    const second = begin(onPort("silent"));
    await ended(first);
    expect(first.state).toBe("stopped");
    expect(second.state).toBe("running");
    expect(readCheck(`u${user}`, 1, first.id)).toBeNull();
    expect(readCheck(`u${user}`, 1, second.id)).toBe(second);
    expect(readCheck(`u${user}`, 2, second.id)).toBeNull();
    expect(readCheck("someone", 1, second.id)).toBeNull();
    expect(stopCheck("someone", 1, second.id)).toBe(false);
    stopCheck(`u${user}`, 1, second.id);
  });

  it("ends when nobody asks for it, and after a minute", async () => {
    mocks.ping.mockReturnValue(new Promise(() => {}));
    vi.useFakeTimers();
    const left = begin(planned());
    await vi.advanceTimersByTimeAsync(12_000);
    expect(left.state).toBe("stopped");

    const long = begin(planned());
    for (let i = 0; i < 61; i++) {
      readCheck(`u${user}`, 1, long.id);
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(long.state).toBe("timedOut");
  });
});
