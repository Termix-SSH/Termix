import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  CUT_NOTE,
  MAX_OUTPUT_BYTES,
  OutputTail,
} from "../../../features/snippets/output.js";
import { executeOnHost } from "../../../features/snippets/execute-routes.js";
import { createRunStore } from "../../../features/snippets/runs.js";
import type { FeatureContext } from "../../../features/types.js";

type Stream = EventEmitter & {
  stderr: EventEmitter;
  signal: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  write: ReturnType<typeof vi.fn>;
};

/** A host whose command does what the test tells its stream to. */
function host(command: (stream: Stream) => void) {
  const stream = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    signal: vi.fn(),
    close: vi.fn(),
    write: vi.fn(),
  }) as Stream;
  const client = Object.assign(new EventEmitter(), {
    exec: (_command: string, done: (e: undefined, s: Stream) => void) => {
      done(undefined, stream);
      setImmediate(() => command(stream));
    },
  });
  const ctx = {
    ssh: {
      connect: async () => ({
        client,
        host: { ip: "10.0.0.5", port: 22, username: "root" },
        dispose: () => {},
      }),
      resolveHost: async () => null,
    },
    hosts: { checkAccess: async () => ({ hasAccess: true }) },
    settings: { getUser: async () => false },
    log: { warn: () => {}, error: () => {} },
  } as unknown as FeatureContext;
  return { ctx, stream };
}

const run = (
  ctx: FeatureContext,
  secrets: Record<string, string> = {},
  signal?: AbortSignal,
) => executeOnHost(ctx, "user-1", "uptime", 1, {}, secrets, { signal });

describe("running a command on a host", () => {
  it("keeps only the end of 100 MB and says so", async () => {
    const chunk = Buffer.alloc(1024 * 1024, "a");
    const { ctx } = host((stream) => {
      for (let i = 0; i < 100; i++) stream.emit("data", chunk);
      stream.emit("data", Buffer.from("the end"));
      stream.emit("close", 0);
    });

    const { body } = await run(ctx);

    const output = body.output as string;
    expect(output.startsWith(CUT_NOTE)).toBe(true);
    expect(output.endsWith("the end")).toBe(true);
    expect(output.length).toBeLessThanOrEqual(
      MAX_OUTPUT_BYTES + CUT_NOTE.length,
    );
  });

  it("counts a command ended by a signal as failed", async () => {
    const { ctx } = host((stream) => stream.emit("close", null, "SIGKILL"));

    const { body } = await run(ctx);

    expect(body.success).toBe(false);
    expect(body.error).toBe("Killed by signal SIGKILL");
  });

  it("ends the remote command when the run is stopped", async () => {
    const stop = new AbortController();
    const { ctx, stream } = host((s) => {
      s.emit("data", Buffer.from("half way"));
      stop.abort();
    });

    const { body } = await run(ctx, {}, stop.signal);

    expect(stream.signal).toHaveBeenCalledWith("TERM");
    expect(stream.close).toHaveBeenCalled();
    expect(body).toMatchObject({ stopped: true, output: "half way" });
  });

  it("stops while a host is still connecting and closes it later", async () => {
    const dispose = vi.fn();
    let arrive = () => {};
    const ctx = {
      ssh: {
        connect: () =>
          new Promise((resolve) => {
            arrive = () => resolve({ dispose });
          }),
      },
    } as unknown as FeatureContext;
    const stopping = new AbortController();
    const running = run(ctx, {}, stopping.signal);
    stopping.abort();
    expect((await running).body).toMatchObject({ stopped: true });
    arrive();
    await vi.waitFor(() => expect(dispose).toHaveBeenCalled());
  });

  it("does not start a command once the run is stopped", async () => {
    const ran = vi.fn();
    const { ctx } = host(ran);

    const { body } = await run(ctx, {}, AbortSignal.abort());

    expect(body.stopped).toBe(true);
    expect(ran).not.toHaveBeenCalled();
  });

  it("hides a secret a terminal printed over several lines", async () => {
    const { ctx } = host((stream) => {
      stream.emit("data", Buffer.from("key:\r\nAAAA\r\nBBBB\r\n"));
      stream.emit("close", 0);
    });

    const { body } = await run(ctx, { KEY: "AAAA\nBBBB" });

    expect(body.output).toBe("key:\r\n••••\r\n");
  });

  it("never shows half a secret where the output was cut", () => {
    const secret = "s3cr3t-token-value";
    const tail = new OutputTail({ T: secret }, 64);
    tail.add(Buffer.from(`${"x".repeat(200)}${secret}${"y".repeat(50)}`));
    const second = new OutputTail({ T: secret }, 30);
    second.add(Buffer.from(`${secret}${"y".repeat(25)}`));

    for (const text of [tail.text(), second.text()]) {
      expect(text).not.toContain("value");
      expect(text).not.toContain("s3cr3t");
      expect(text.startsWith(CUT_NOTE)).toBe(true);
    }
  });
});

describe("a many host run", () => {
  const jobStore = () => {
    let stop: (() => void) | undefined;
    const events: string[] = [];
    return {
      events,
      stop: () => stop?.(),
      start: ((input: { stop?: () => void }) => {
        stop = input.stop;
        return {
          id: "job-1",
          update: () => {},
          done: () => events.push("done"),
          fail: () => events.push("fail"),
          stopped: () => events.push("stopped"),
        };
      }) as never,
    };
  };
  const input = {
    userId: "user-1",
    snippet: { id: 1, name: "Check", content: "uptime" },
    hosts: [{ id: 1, name: "one" }],
    inputValues: {},
    secretValues: {},
  };
  const ctx = { log: { error: () => {} } } as unknown as FeatureContext;

  it("stops a host that is running", async () => {
    const jobs = jobStore();
    const store = createRunStore(
      async (_c, _u, _content, _host, _in, _secrets, limits) => {
        await new Promise((resolve) =>
          limits?.signal?.addEventListener("abort", resolve),
        );
        return { status: 200, body: { stopped: true, output: "half" } };
      },
      jobs,
    );

    const { run, done } = store.start(ctx, input);
    jobs.stop();
    await done;

    expect(run.hosts[0]).toMatchObject({ state: "skipped", output: "half" });
    expect(jobs.events).toEqual(["stopped"]);
  });

  it("ends when a host throws", async () => {
    const jobs = jobStore();
    const store = createRunStore(async () => {
      throw new Error("database is gone");
    }, jobs);

    const { run, done } = store.start(ctx, input);
    await done;

    expect(run.state).toBe("done");
    expect(run.hosts[0].state).toBe("failed");
    expect(jobs.events).toEqual(["fail"]);
  });

  it("keeps less output per host the more hosts there are", async () => {
    const store = createRunStore(
      async () => ({
        status: 200,
        body: { success: true, output: "x".repeat(100_000) },
      }),
      jobStore(),
    );

    const { run, done } = store.start(ctx, {
      ...input,
      hosts: Array.from({ length: 200 }, (_, id) => ({ id, name: `${id}` })),
    });
    await done;

    expect(run.hosts[0].output.startsWith(CUT_NOTE)).toBe(true);
    const kept = run.hosts.reduce((sum, h) => sum + h.output.length, 0);
    expect(kept).toBeLessThan(1.1 * 1024 * 1024);
  });
});
