import { describe, expect, it, vi } from "vitest";
import {
  portStream,
  transportSock,
} from "../../../../plugins/sandbox/child/port-stream.js";
import { StreamPort } from "../../../../plugins/sandbox/rpc.js";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function fromCore() {
  const frames: unknown[] = [];
  return {
    port: new StreamPort("s1", (frame) => frames.push(frame)),
    endpoint: { notify: vi.fn() },
    frames,
  };
}

describe("transportSock", () => {
  it("closes when core ends the route, so ssh2 sees the connection go", async () => {
    const { port, endpoint, frames } = fromCore();
    const sock = transportSock(port, endpoint);
    const closed = vi.fn();
    sock.on("close", closed);
    sock.resume();

    port.receive("x", undefined);
    await wait(20);

    expect(closed).toHaveBeenCalled();
    expect(frames).toContainEqual(
      expect.objectContaining({ s: "s1", op: "x" }),
    );
  });
});

describe("portStream", () => {
  it("stays open for writing after core ends its side", async () => {
    const { port, endpoint } = fromCore();
    const stream = portStream(port, endpoint);
    const closed = vi.fn();
    stream.on("close", closed);
    stream.resume();

    port.receive("x", undefined);
    await wait(20);

    expect(stream.readableEnded).toBe(true);
    expect(stream.writable).toBe(true);
    expect(closed).not.toHaveBeenCalled();
  });
});
