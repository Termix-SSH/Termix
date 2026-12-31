import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { createUserEvents } from "../../http/user-events.js";

function stream(waiting = 0) {
  const written: string[] = [];
  const res = {
    writableLength: waiting,
    writeHead: vi.fn(),
    write: (text: string) => written.push(text),
    end: vi.fn(),
    destroy: vi.fn(),
  };
  return { req: new EventEmitter() as unknown as Request, res, written };
}

const open = (
  hub: ReturnType<typeof createUserEvents>,
  { req, res }: ReturnType<typeof stream>,
  topics: string[],
) => hub.open(req, res as unknown as Response, "u1", topics);

describe("user events", () => {
  it("writes the text once for every window on the topic", async () => {
    const hub = createUserEvents();
    const [a, b, other] = [stream(), stream(), stream()];
    await open(hub, a, ["jobs"]);
    await open(hub, b, ["jobs", "alerts"]);
    await open(hub, other, ["alerts"]);
    const toJSON = vi.fn(() => ({ n: 1 }));

    hub.publish("u1", "jobs", "job", { toJSON });

    expect(a.written).toEqual(['event: job\ndata: {"n":1}\n\n']);
    expect(b.written).toEqual(a.written);
    expect(other.written).toEqual([]);
    expect(toJSON).toHaveBeenCalledTimes(1);
    hub.publish("u1", "nobody", "x", { toJSON });
    expect(toJSON).toHaveBeenCalledTimes(1);
  });

  it("lets go of a window that stopped reading", async () => {
    const hub = createUserEvents();
    const slow = stream(5 * 1024 * 1024);
    await open(hub, slow, ["jobs"]);
    hub.publish("u1", "jobs", "job", {});
    expect(slow.res.destroy).toHaveBeenCalled();
    expect(slow.written).toEqual([]);
  });

  it("forgets a window once its connection closed", async () => {
    const hub = createUserEvents();
    const one = stream();
    await open(hub, one, ["jobs"]);
    expect(hub.users("jobs")).toEqual(["u1"]);
    one.req.emit("close");
    expect(hub.users("jobs")).toEqual([]);
  });
});
