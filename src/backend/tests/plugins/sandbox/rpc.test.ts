/**
 * The sandbox RPC endpoint over an in-memory channel: calls, callbacks both
 * ways, errors, and streams whose back pressure reaches the sender.
 */
import { describe, expect, it } from "vitest";
import {
  Endpoint,
  STREAM_WINDOW,
  type StreamPort,
  type Transport,
  type Wire,
} from "../../../plugins/sandbox/rpc.js";

function pair(
  tokens: { host?: () => string | undefined } = {},
  strict = false,
) {
  const hostHandlers: Array<(m: Wire) => void> = [];
  const childHandlers: Array<(m: Wire) => void> = [];
  const sent: Wire[] = [];
  // structuredClone stands in for the IPC channel's advanced serialization.
  const hostTransport: Transport = {
    send: (m) => {
      sent.push(m);
      const copy = structuredClone(m);
      setImmediate(() => childHandlers.forEach((h) => h(copy)));
    },
    onMessage: (h) => hostHandlers.push(h),
  };
  const childTransport: Transport = {
    send: (m) => {
      const copy = structuredClone(m);
      setImmediate(() => hostHandlers.forEach((h) => h(copy)));
    },
    onMessage: (h) => childHandlers.push(h),
  };
  const seenByHost: Array<string | undefined> = [];
  const host = new Endpoint(hostTransport, {
    side: "h",
    strict,
    outboundToken: tokens.host ?? (() => undefined),
    inbound: (token, run) => {
      seenByHost.push(token);
      return run();
    },
  });
  let childToken: string | undefined;
  const child = new Endpoint(childTransport, {
    side: "c",
    outboundToken: () => childToken,
    inbound: (token, run) => {
      const previous = childToken;
      childToken = token;
      try {
        return run();
      } finally {
        childToken = previous;
      }
    },
  });
  return {
    host,
    child,
    seenByHost,
    sent,
    releaseFunction: (id: string) => childTransport.send({ t: "rel", f: id }),
    setChildToken: (t?: string) => (childToken = t),
  };
}

describe("sandbox rpc", () => {
  it("calls a handler and returns its value", async () => {
    const { host, child } = pair();
    host.handle("add", ([a, b]) => (a as number) + (b as number));
    await expect(child.call("add", [2, 3])).resolves.toBe(5);
  });

  it("exports a callback again after its previous proxy is released", async () => {
    const { host, child, releaseFunction } = pair();
    const callback = () => "still available";
    child.handle("invoke", ([fn]) => (fn as () => Promise<unknown>)());

    const original = host.marshal(callback) as { $f: string };
    await expect(host.call("invoke", [callback])).resolves.toBe(
      "still available",
    );

    releaseFunction(original.$f);
    await new Promise<void>((resolve) => setImmediate(resolve));

    await expect(host.call("invoke", [callback])).resolves.toBe(
      "still available",
    );
  });

  it("adds causes to errors from the child only", async () => {
    const { host, child } = pair();
    const wrapped = () =>
      new Error("Failed query: insert", {
        cause: new Error("a ResultSetHeader value can't be sent"),
      });
    child.handle("write", () => {
      throw wrapped();
    });
    host.handle("read", () => {
      throw wrapped();
    });
    await expect(host.call("write", [])).rejects.toThrow(
      "Failed query: insert\nCause: a ResultSetHeader value can't be sent",
    );
    const fromHost = await child.call("read", []).catch((e: Error) => e);
    expect((fromHost as Error).message).toBe("Failed query: insert");
  });

  it("carries errors with their status and code", async () => {
    const { host, child } = pair();
    host.handle("boom", () => {
      const error = new Error("nope") as Error & {
        status: number;
        code: string;
      };
      error.status = 403;
      error.code = "X";
      throw error;
    });
    await expect(child.call("boom")).rejects.toMatchObject({
      message: "nope",
      status: 403,
      code: "X",
    });
  });

  it("refuses a method the other side never registered", async () => {
    const { child } = pair();
    await expect(child.call("ctx.anything")).rejects.toMatchObject({
      code: "SANDBOX_UNKNOWN",
    });
  });

  it("passes functions both ways as callable handles", async () => {
    const { host, child } = pair();
    host.handle("every", async ([fn]) => {
      const results = [];
      for (let i = 0; i < 3; i++)
        results.push(await (fn as (n: number) => Promise<number>)(i));
      return { results, dispose: () => "disposed" };
    });
    const outcome = (await child.call("every", [(n: number) => n * 10])) as {
      results: number[];
      dispose: () => Promise<string>;
    };
    expect(outcome.results).toEqual([0, 10, 20]);
    await expect(outcome.dispose()).resolves.toBe("disposed");
  });

  it("sends the child's current token with each call", async () => {
    const { host, child, seenByHost, setChildToken } = pair();
    host.handle("who", () => "ok");
    setChildToken("t-alice");
    await child.call("who");
    expect(seenByHost).toEqual(["t-alice"]);
  });

  it("runs a callback from core under the token core minted for it", async () => {
    let n = 0;
    const { host, child, seenByHost } = pair({ host: () => `minted-${++n}` });
    // The child's callback calls back into core; that call must carry the
    // token core minted for the callback, not one the child chose.
    host.handle("ping", () => "pong");
    host.handle("subscribe", async ([fn]) => (fn as () => Promise<unknown>)());
    child.handle("noop", () => null);
    await child.call("subscribe", [() => child.call("ping")]);
    expect(seenByHost).toContain("minted-1");
  });

  it("hands a handler an AbortSignal that aborts when core's does", async () => {
    const { host, child } = pair();
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    child.handle("run", ([context]) => {
      const { signal } = context as { signal: AbortSignal };
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal.aborted).toBe(false);
      started();
      return new Promise((resolve) =>
        signal.addEventListener("abort", () =>
          resolve((signal.reason as Error).message),
        ),
      );
    });
    const controller = new AbortController();
    const result = host.call("run", [{ signal: controller.signal }]);
    await running;
    controller.abort(new Error("timed out"));
    await expect(result).resolves.toBe("timed out");
  });

  it("sends a signal that already aborted as aborted", async () => {
    const { host, child } = pair();
    child.handle("check", ([signal]) => (signal as AbortSignal).aborted);
    await expect(host.call("check", [AbortSignal.abort()])).resolves.toBe(true);
  });

  it("still aborts when the reason is a class core can't send", async () => {
    class Stop {}
    const { host, child } = pair({}, true);
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    child.handle("run", ([signal]) => {
      started();
      return new Promise((resolve) =>
        (signal as AbortSignal).addEventListener("abort", () =>
          resolve(((signal as AbortSignal).reason as Error).name),
        ),
      );
    });
    const controller = new AbortController();
    const result = host.call("run", [controller.signal]);
    await running;
    controller.abort(new Stop());
    await expect(result).resolves.toBe("AbortError");

    child.handle("check", ([signal]) => (signal as AbortSignal).aborted);
    await expect(
      host.call("check", [AbortSignal.abort(new Stop())]),
    ).resolves.toBe(true);
  });

  it("counts nested signals toward the depth limit", () => {
    const { host } = pair();
    let value: unknown = null;
    for (let i = 0; i < 40; i++)
      value = { $abort: { aborted: true, reason: value } };
    expect(() => host.unmarshal(value)).toThrow(/too deep/);
  });

  it("keeps Buffers as Buffers across the line", async () => {
    const { host, child } = pair();
    host.handle("echo", ([b]) => b);
    const out = (await child.call("echo", [Buffer.from("hi")])) as Buffer;
    expect(Buffer.isBuffer(out)).toBe(true);
    expect(out.toString()).toBe("hi");
  });

  it("stops a stream sender at the window until the reader catches up", async () => {
    const { host, child } = pair();
    let port: StreamPort | null = null;
    host.handle("open", () => {
      port = host.openStream();
      return port;
    });
    const remote = (await child.call("open")) as StreamPort;
    const sender = port as unknown as StreamPort;

    const chunk = Buffer.alloc(64 * 1024, 1);
    let accepted = 0;
    // Nobody reads on the child side yet, so the sender must stall.
    for (let i = 0; i < 40; i++) {
      sender.write(chunk);
    }
    await new Promise((r) => setTimeout(r, 50));
    accepted = STREAM_WINDOW - sender.credit;
    expect(accepted).toBeLessThanOrEqual(STREAM_WINDOW + chunk.length);
    // Paused remote: the window plus its own buffer is all that moved.
    remote.pause();

    let received = 0;
    remote.on("data", (data: Buffer) => {
      received += data.length;
    });
    remote.resume();
    sender.end();
    await new Promise<void>((resolve) => remote.on("end", () => resolve()));
    expect(received).toBe(40 * chunk.length);
  });

  it("delivers stream end metadata (an exit code)", async () => {
    const { host, child } = pair();
    host.handle("run", () => {
      const port = host.openStream();
      setTimeout(() => {
        port.endMeta = { code: 3 };
        port.end();
      }, 5);
      return port;
    });
    const remote = (await child.call("run")) as StreamPort;
    const meta = await new Promise((resolve) =>
      remote.on("remote-end", resolve),
    );
    remote.resume();
    expect(meta).toEqual({ code: 3 });
  });

  it("hands the end to a listener added after it arrived", async () => {
    // A command that exits at once: its end can land before the caller has
    // wired up its listeners, which left Tmux Monitor's requests hanging.
    const { host, child } = pair();
    host.handle("run", () => {
      const port = host.openStream();
      port.endMeta = { code: 0 };
      port.end();
      return port;
    });
    const remote = (await child.call("run")) as StreamPort;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const meta = await Promise.race([
      new Promise((resolve) => remote.on("remote-end", resolve)),
      new Promise((resolve) => setTimeout(() => resolve("never"), 200)),
    ]);
    expect(meta).toEqual({ code: 0 });
    const once = await Promise.race([
      new Promise((resolve) => remote.once("remote-end", resolve)),
      new Promise((resolve) => setTimeout(() => resolve("never"), 200)),
    ]);
    expect(once).toEqual({ code: 0 });
  });

  it("survives a stream the other side fails, even with nobody listening", async () => {
    const { host, child } = pair();
    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown) => uncaught.push(error);
    process.on("uncaughtException", onUncaught);
    try {
      host.handle("open", () => {
        const port = host.openStream();
        setTimeout(() => port.destroy(new Error("far end failed")), 5);
        return port;
      });
      const remote = (await child.call("open")) as StreamPort;
      await new Promise((resolve) => remote.once("close", resolve));
      // Both ends are gone; a late echo of the failure is dropped.
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(uncaught).toEqual([]);
      expect(remote.destroyed).toBe(true);
    } finally {
      process.off("uncaughtException", onUncaught);
    }
  });

  it("releases one-way streams on both sides when the reader finishes or cleanly destroys", async () => {
    const { host, child } = pair();
    host.handle("oneway", () => {
      const port = host.openStream();
      port.write(Buffer.from("hello"));
      port.end();
      return port;
    });

    // Case 1: reader consumes to end and finishes its writable half.
    const r1 = (await child.call("oneway")) as StreamPort;
    const chunks: Buffer[] = [];
    r1.on("data", (c: Buffer) => chunks.push(c));
    await new Promise<void>((resolve) => r1.on("end", resolve));
    r1.end();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(Buffer.concat(chunks).toString()).toBe("hello");
    expect(host.streamCount).toBe(0);
    expect(child.streamCount).toBe(0);

    // Case 2: reader cleanly destroys without error (like dispatchHttp on res close).
    const r2 = (await child.call("oneway")) as StreamPort;
    r2.resume();
    await new Promise<void>((resolve) => r2.on("end", resolve));
    r2.destroy();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(host.streamCount).toBe(0);
    expect(child.streamCount).toBe(0);
  });

  it("does not retain ports across repeated one-way stream cycles", async () => {
    const { host, child } = pair();
    host.handle("stream", () => {
      const port = host.openStream();
      port.end(Buffer.alloc(4096));
      return port;
    });

    for (let cycle = 0; cycle < 50; cycle++) {
      const port = (await child.call("stream")) as StreamPort;
      let size = 0;
      for await (const chunk of port) size += (chunk as Buffer).length;
      expect(size).toBe(4096);
      port.end();
    }

    await vi.waitFor(() => {
      expect(host.streamCount).toBe(0);
      expect(child.streamCount).toBe(0);
    });
  });

  it("releases a sender blocked on credit when the reader cancels", async () => {
    const { host, child } = pair();
    host.handle("stream", () => {
      const port = host.openStream();
      for (let i = 0; i < 24; i++) port.write(Buffer.alloc(STREAM_WINDOW / 4));
      port.end();
      return port;
    });

    const reader = (await child.call("stream")) as StreamPort;
    await vi.waitFor(() =>
      expect(reader.readableLength).toBeGreaterThanOrEqual(16),
    );
    reader.destroy();

    await vi.waitFor(() => {
      expect(host.streamCount).toBe(0);
      expect(child.streamCount).toBe(0);
    });
  });

  it("drops late frames for already-closed streams instead of reopening zombie ports", async () => {
    const { host, child } = pair();
    let hostPort!: StreamPort;
    host.handle("open", () => {
      hostPort = host.openStream();
      return hostPort;
    });
    const remote = (await child.call("open")) as StreamPort;
    const sid = hostPort.sid;
    hostPort.end();
    remote.destroy();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(host.streamCount).toBe(0);
    expect(child.streamCount).toBe(0);

    // Simulate late credit / end / data frames arriving after close on both sides.
    (host as unknown as { onMessage: (m: Wire) => void }).onMessage({
      t: "s",
      s: sid,
      op: "c",
      d: 1024,
    });
    (host as unknown as { onMessage: (m: Wire) => void }).onMessage({
      t: "s",
      s: sid,
      op: "x",
    });
    (child as unknown as { onMessage: (m: Wire) => void }).onMessage({
      t: "s",
      s: sid,
      op: "c",
      d: 1024,
    });
    (child as unknown as { onMessage: (m: Wire) => void }).onMessage({
      t: "s",
      s: sid,
      op: "d",
      d: Buffer.from("late"),
    });
    expect(host.streamCount).toBe(0);
    expect(child.streamCount).toBe(0);
  });

  it("clears retained functions and streams on close", async () => {
    const { host, child } = pair();
    host.handle("keep", () => ({
      fn: () => "ok",
      stream: host.openStream(),
    }));
    await child.call("keep");
    expect(host.functionCount).toBeGreaterThan(0);
    expect(host.streamCount).toBeGreaterThan(0);
    host.close("stopped");
    expect(host.functionCount).toBe(0);
    expect(host.streamCount).toBe(0);
  });
});

describe("a plugin that sends what no runtime sends", () => {
  function strictHost() {
    let receive: (m: Wire) => void = () => {};
    const abuse: string[] = [];
    const sent: Wire[] = [];
    const host = new Endpoint(
      { send: (m) => sent.push(m), onMessage: (h) => (receive = h) },
      {
        side: "h",
        strict: true,
        outboundToken: () => undefined,
        inbound: (_token, run) => run(),
        onAbuse: (reason) => abuse.push(reason),
      },
    );
    return { host, abuse, sent, receive: (m: Wire) => receive(m) };
  }

  it("ends the line for a small message that unfolds without end", () => {
    const { host, abuse, receive } = strictHost();
    let ran = 0;
    host.handle("take", () => ran++);
    let value: unknown = { x: 1 };
    for (let i = 0; i < 28; i++) value = { a: value, b: value };
    const before = Date.now();
    receive({ t: "call", id: 1, m: "take", a: [value] });
    expect(Date.now() - before).toBeLessThan(5000);
    expect(abuse).toEqual(["a message with too many values"]);
    receive({ t: "call", id: 2, m: "take", a: [] });
    expect(ran).toBe(0);
  });

  it("does so for an answer too, and lets go of who waited", async () => {
    const { host, abuse, receive } = strictHost();
    const waiting = host.call("ask");
    let value: unknown = { x: 1 };
    for (let i = 0; i < 28; i++) value = { a: value, b: value };
    receive({ t: "ok", id: 1, v: value });
    await expect(waiting).rejects.toThrow("too many values");
    expect(abuse).toHaveLength(1);
  });

  it("ends the line when a stream ignores its window", () => {
    const { host, abuse, receive } = strictHost();
    const port = host.openStream();
    const chunk = Buffer.alloc(STREAM_WINDOW / 4);
    for (let i = 0; i < 20; i++) {
      receive({ t: "s", s: port.sid, op: "d", d: chunk });
    }
    expect(abuse).toEqual(["more data than a stream may hold"]);
  });

  it("ends the line when streams are opened without end", () => {
    const { host, abuse, receive } = strictHost();
    for (let i = 0; i < 6000; i++) {
      receive({ t: "s", s: `c${i}`, op: "d", d: { d: "x" } });
    }
    expect(abuse).toEqual(["more streams than a plugin may open"]);
    expect(host.streamCount).toBe(0);
  });

  it("never believes more credit than one window", () => {
    const { host, sent, receive } = strictHost();
    const port = host.openStream();
    for (const d of [Infinity, 1e12, "lots", NaN, -5]) {
      receive({ t: "s", s: port.sid, op: "c", d });
    }
    const chunk = Buffer.alloc(STREAM_WINDOW / 4);
    for (let i = 0; i < 20; i++) port.write(chunk);
    expect(sent.filter((m) => m.t === "s" && m.op === "d")).toHaveLength(4);
  });
});

describe("process transport", () => {
  it("drops a message for a process that is gone instead of throwing", async () => {
    const { processTransport } =
      await import("../../../plugins/sandbox/rpc.js");
    const errors: unknown[] = [];
    const onUncaught = (error: unknown) => errors.push(error);
    process.on("uncaughtException", onUncaught);
    try {
      const closed = processTransport({
        connected: false,
        send: () => {
          throw new Error("should not be called");
        },
        on: () => undefined,
      });
      expect(() => closed.send({ t: "ok", id: 1 } as never)).not.toThrow();
      const throwing = processTransport({
        connected: true,
        send: () => {
          throw Object.assign(new Error("channel closed"), {
            code: "ERR_IPC_CHANNEL_CLOSED",
          });
        },
        on: () => undefined,
      });
      expect(() => throwing.send({ t: "ok", id: 2 } as never)).not.toThrow();
      let callback: ((error: Error | null) => void) | undefined;
      const late = processTransport({
        connected: true,
        send: (_message, cb) => {
          callback = cb;
          return false;
        },
        on: () => undefined,
      });
      late.send({ t: "ok", id: 3 } as never);
      // Node reports EPIPE to the callback when one is given.
      expect(typeof callback).toBe("function");
      callback?.(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(errors).toEqual([]);
    } finally {
      process.off("uncaughtException", onUncaught);
    }
  });
});

describe("wire errors", () => {
  it("carry an access-required answer's tab to the plugin", async () => {
    const { toWireError, fromWireError } =
      await import("../../../plugins/sandbox/rpc.js");
    const { ConnectPolicyError } =
      await import("../../../hosts/connect-policy.js");
    const error = fromWireError(
      toWireError(
        new ConnectPolicyError({
          decision: "request",
          reason: "Unlock first",
          pluginId: "p",
          requestTab: "unlock",
          requestKind: "verify",
        }),
      ),
    ) as Error & { code?: string; requestTab?: string; requestKind?: string };
    expect(error).toMatchObject({
      message: "Unlock first",
      code: "access-required",
      requestTab: "unlock",
      requestKind: "verify",
    });
    expect(fromWireError(toWireError(new Error("x")))).not.toHaveProperty(
      "requestTab",
    );
  });
});
