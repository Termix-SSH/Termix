/**
 * What one plugin process can make core do has limits: the size of a message
 * once read, data and streams it opens, timers, log lines and audit lines.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../plugins/permissions.js", () => ({
  hasCapability: async () => true,
}));

import {
  limitPluginAudit,
  resetPluginAuditLimitForTests,
  takePluginAuditLine,
} from "../../../audit/plugin-audit-limit.js";
import { PluginBridge } from "../../../plugins/sandbox/bridge.js";
import {
  Endpoint,
  STREAM_WINDOW,
  type Wire,
} from "../../../plugins/sandbox/rpc.js";
import { SandboxTokenStore } from "../../../plugins/sandbox/tokens.js";

describe("GHSA-3pc2-w7m6-89j9: messages", () => {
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

  it("ends only the stream when a chunk trips its reader", async () => {
    const { host, abuse, receive } = strictHost();
    const port = host.openStream();
    port.on("data", (chunk) => {
      if (!("h" in (chunk as object))) throw new TypeError("not a head");
    });
    const push = () => receive({ t: "s", s: port.sid, op: "d", d: "text" });
    // The reader starts a moment later, so an error there would be uncaught.
    push();
    await vi.waitFor(() => expect(port.destroyed).toBe(true));
    expect(abuse).toEqual([]);
  });

  it("does so when the end of a stream trips its reader", async () => {
    const { host, receive } = strictHost();
    const port = host.openStream();
    port.on("remote-end", (meta) => (meta as { code: string }).code.trim());
    expect(() =>
      receive({ t: "s", s: port.sid, op: "x", d: null }),
    ).not.toThrow();
    expect(port.destroyed).toBe(true);
  });
});

function bridgeWith(ctx: Record<string, unknown>) {
  let receive: (m: Wire) => void = () => {};
  const replies: Wire[] = [];
  const bridge = new PluginBridge(
    { send: (m) => replies.push(m), onMessage: (h) => (receive = h) },
    {
      manifest: { id: "sample", capabilities: [], sandbox: {} } as never,
      ctx: ctx as never,
      tokens: new SandboxTokenStore(),
      dialect: "sqlite",
    },
  );
  return { bridge, replies, receive: (m: Wire) => receive(m) };
}

describe("GHSA-3pc2-w7m6-89j9: timers and lines", () => {
  afterEach(() => {
    vi.useRealTimers();
    resetPluginAuditLimitForTests();
  });

  it("stops handing out timers past a number no plugin needs", async () => {
    let timers = 0;
    const { bridge, replies, receive } = bridgeWith({
      schedule: { after: () => (timers++, () => {}) },
    });
    for (let id = 1; id <= 10_050; id++) {
      receive({
        t: "call",
        id,
        m: "ctx.schedule.after",
        a: [1e9, { $f: "cf1" }],
      });
    }
    await vi.waitFor(() => expect(replies).toHaveLength(10_050));
    expect(timers).toBe(10_000);
    expect(replies.filter((m) => m.t === "err")).toHaveLength(50);
    bridge.close("done");
  });

  it("writes a set number of log lines a minute and says how many are gone", async () => {
    vi.useFakeTimers();
    const lines: string[] = [];
    const write = (text: string) => void lines.push(text);
    const { bridge, receive } = bridgeWith({
      log: { info: write, warn: write, error: write, debug: write },
    });
    const log = (text: string) =>
      receive({ t: "call", id: 1, m: "log", a: ["info", text] });
    vi.setSystemTime(1_000_000);
    for (let i = 0; i < 1000; i++) log(`line ${i}`);
    await vi.advanceTimersByTimeAsync(10);
    expect(lines).toHaveLength(600);
    vi.setSystemTime(1_100_000);
    log("later");
    await vi.advanceTimersByTimeAsync(10);
    expect(lines.slice(600)).toEqual(["dropped 400 log lines", "later"]);
    bridge.close("done");
  });

  it("keeps one plugin from filling the audit log", () => {
    vi.useFakeTimers();
    limitPluginAudit("sample");
    const take = (action: string, id = "sample") =>
      takePluginAuditLine(id, action, true);
    const all = Array.from({ length: 5000 }, () => take("kv_set"));
    expect(all.filter((v) => v === "write")).toHaveLength(600);
    expect(all.filter((v) => v === "note")).toHaveLength(1);
    // Work of another kind still shows, however much came before it.
    expect(take("ssh_connect")).toBe("write");
    expect(take("ssh_connect")).toBe("skip");
    // A built-in feature is never limited.
    for (let i = 0; i < 2000; i++) expect(take("x", "docker")).toBe("write");
    vi.advanceTimersByTime(10 * 60_000);
    expect(take("kv_set")).toBe("write");
  });
});
