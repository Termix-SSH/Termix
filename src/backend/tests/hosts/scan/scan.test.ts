import { createServer, type Server, type Socket } from "node:net";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
  job: {
    update: vi.fn(),
    done: vi.fn(),
    fail: vi.fn(),
    stopped: vi.fn(),
  },
}));
vi.mock("../../../jobs/jobs.js", () => ({
  jobs: { start: vi.fn(() => mocks.job) },
}));
vi.mock("../../../hosts/connect/connect-host.js", () => ({
  connectHost: vi.fn(),
}));

const { directDialer, sshDialer } = await import("../../../hosts/scan/dial.js");
const { identify } = await import("../../../hosts/scan/probe.js");
const { currentRun, resetRuns, startRun, stopRun } =
  await import("../../../hosts/scan/runs.js");
const { connectHost } = await import("../../../hosts/connect/connect-host.js");

const servers: Server[] = [];
const sockets: Socket[] = [];
const ports: Record<string, number> = {};

async function listen(name: string, handle: (socket: Socket) => void) {
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on("error", () => {});
    handle(socket);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  ports[name] = (server.address() as { port: number }).port;
}

beforeAll(async () => {
  await listen("ssh", (s) =>
    s.write("welcome\r\nSSH-2.0-OpenSSH_9.9\x1b[31m\r\n"),
  );
  await listen("vnc", (s) => s.write("RFB 003.008\n"));
  await listen("rdp", (s) =>
    s.once("data", (data) => {
      if (data[0] === 3 && data[5] === 0xe0) {
        s.write(Buffer.from("030000130ed000001234000200080002000000", "hex"));
      }
    }),
  );
  await listen("other", (s) => s.end("220 ftp ready\r\n"));
  await listen("silent", () => {});
});

afterAll(() => {
  for (const socket of sockets) socket.destroy();
  for (const server of servers) server.close();
});

beforeEach(() => {
  resetRuns();
  Object.values(mocks.job).forEach((fn) => fn.mockClear());
});

const probe = async (name: string, port = ports[name]) => {
  const stream = await directDialer().open("127.0.0.1", port);
  return identify(stream!, port, 200);
};

const finished = () =>
  vi.waitFor(() => expect(currentRun("u1")?.endedAt).not.toBeNull(), {
    timeout: 15000,
  });

describe("scan probes", () => {
  it("reads the SSH banner, past other lines and control bytes", async () => {
    expect(await probe("ssh")).toEqual({
      port: ports.ssh,
      protocol: "ssh",
      banner: "SSH-2.0-OpenSSH_9.9[31m",
    });
  });

  it("reads the VNC version and the RDP reply", async () => {
    expect(await probe("vnc")).toMatchObject({
      protocol: "vnc",
      banner: "RFB 003.008",
    });
    expect(await probe("rdp")).toMatchObject({ protocol: "rdp" });
  });

  it("lists an open port that is none of the three", async () => {
    expect(await probe("other")).toMatchObject({
      protocol: null,
      banner: "220 ftp ready",
    });
    expect(await probe("silent")).toMatchObject({
      protocol: null,
      banner: null,
    });
  });

  it("answers null for a closed port", async () => {
    const closed = createServer();
    await new Promise<void>((done) => closed.listen(0, "127.0.0.1", done));
    const { port } = closed.address() as { port: number };
    await new Promise((done) => closed.close(done));
    expect(await directDialer().open("127.0.0.1", port)).toBeNull();
  });
});

describe("scan run", () => {
  const start = (over: Partial<Parameters<typeof startRun>[0]> = {}) =>
    startRun({
      userId: "u1",
      range: "10.0.0.1-3",
      addresses: ["10.0.0.1", "10.0.0.2", "10.0.0.3"],
      ports: [22, 5900],
      viaHostId: null,
      // Every "machine" is a local listener.
      dial: {
        concurrency: 4,
        failure: () => null,
        close: () => {},
        open: (address, port) =>
          address === "10.0.0.2"
            ? Promise.resolve(null)
            : directDialer().open(
                "127.0.0.1",
                port === 22 ? ports.ssh : ports.vnc,
              ),
      },
      ...over,
    });

  it("lists what answered and finishes the job", async () => {
    await start();
    await finished();
    const run = currentRun("u1")!;
    expect(run).toMatchObject({ state: "done", done: 6, total: 6 });
    expect([...run.found.keys()].sort()).toEqual(["10.0.0.1", "10.0.0.3"]);
    expect(run.found.get("10.0.0.1")!.ports.map((p) => p.protocol)).toEqual([
      "ssh",
      "vnc",
    ]);
    expect(mocks.job.done).toHaveBeenCalled();
  });

  it("runs one at a time per user and stops", async () => {
    const hanging = {
      concurrency: 1,
      failure: () => null,
      close: vi.fn(),
      open: () => new Promise<null>((done) => setTimeout(() => done(null), 20)),
    };
    await start({ dial: hanging });
    await expect(start()).rejects.toMatchObject({ code: "busy" });
    expect(stopRun("u1")).toBe(true);
    await finished();
    expect(currentRun("u1")!.state).toBe("stopped");
    expect(currentRun("u1")!.done).toBeLessThan(6);
    expect(hanging.close).toHaveBeenCalled();
    expect(mocks.job.stopped).toHaveBeenCalled();
    expect(stopRun("u1")).toBe(false);
  });

  it("caps scans across users", async () => {
    const forever = {
      concurrency: 1,
      failure: () => null,
      close: () => {},
      open: () => new Promise<null>(() => {}),
    };
    for (const userId of ["a", "b", "c"]) {
      await start({ userId, dial: forever });
    }
    await expect(start({ userId: "d" })).rejects.toMatchObject({
      code: "busy",
    });
  });

  it("keeps the last results when the SSH host can't be reached", async () => {
    await start();
    await finished();
    vi.mocked(connectHost).mockRejectedValueOnce(new Error("secret detail"));
    await expect(
      start({ viaHostId: 4, dial: undefined }),
    ).rejects.toMatchObject({ code: "connectFailed" });
    expect(currentRun("u1")!.found.size).toBe(2);
  });
});

describe("scan through an SSH host", () => {
  const client = (answer: unknown) => ({
    on: vi.fn(),
    forwardOut: vi.fn(
      (
        _from: string,
        _port: number,
        _to: string,
        _toPort: number,
        done: (error: unknown, stream?: unknown) => void,
      ) => {
        if (answer !== "hang") done(answer);
      },
    ),
  });
  const connected = (answer: unknown) => {
    const made = client(answer);
    const dispose = vi.fn();
    vi.mocked(connectHost).mockResolvedValueOnce({
      client: made,
      dispose,
    } as never);
    return { made, dispose };
  };

  it("forwards to the address and closes the connection after", async () => {
    const { made, dispose } = connected(undefined);
    const dialer = await sshDialer(4, "u1");
    await dialer.open("10.0.0.5", 22);
    expect(made.forwardOut.mock.calls[0].slice(2, 4)).toEqual(["10.0.0.5", 22]);
    dialer.close();
    expect(dispose).toHaveBeenCalled();
  });

  it("gives up on the run when the host does not forward", async () => {
    connected({ reason: 1 });
    const dialer = await sshDialer(4, "u1");
    expect(await dialer.open("10.0.0.5", 22)).toBeNull();
    expect(dialer.failure()?.code).toBe("forwardingRefused");
  });

  it("takes a refused port as closed, and a silent one after a wait", async () => {
    connected({ reason: 2 });
    const refused = await sshDialer(4, "u1");
    expect(await refused.open("10.0.0.5", 22)).toBeNull();
    expect(refused.failure()).toBeNull();
    connected("hang");
    const silent = await sshDialer(4, "u1", 20);
    expect(await silent.open("10.0.0.5", 22)).toBeNull();
  });
});
