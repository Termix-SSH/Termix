import { describe, expect, it } from "vitest";
import {
  limitResponse,
  readBodyLimited,
  readTextLimited,
} from "../../utils/read-limited.js";

/** A response that streams `chunks` chunks of 64 KiB with no length. */
function endless(chunks: number): { response: Response; sent: () => number } {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= chunks) return controller.close();
      sent++;
      controller.enqueue(new Uint8Array(64 * 1024));
    },
  });
  return { response: new Response(body), sent: () => sent };
}

describe("limited response reading", () => {
  it("reads a body under the limit", async () => {
    expect(await readTextLimited(new Response("hello"), 10)).toBe("hello");
    expect((await readBodyLimited(new Response(null), 10)).length).toBe(0);
  });

  it("refuses a declared length over the limit before reading", async () => {
    const response = new Response("x".repeat(100), {
      headers: { "content-length": "100" },
    });
    await expect(readTextLimited(response, 10)).rejects.toThrow(/exceeds/);
  });

  it("stops reading a stream once it passes the limit", async () => {
    const { response, sent } = endless(10_000);
    await expect(readBodyLimited(response, 1024 * 1024)).rejects.toThrow(
      /exceeds/,
    );
    expect(sent()).toBeLessThan(40);
  });

  it("bounds text and json on a limited response", async () => {
    const { response, sent } = endless(10_000);
    const limited = limitResponse(response, 1024 * 1024);
    await expect(limited.text()).rejects.toThrow();
    expect(sent()).toBeLessThan(40);
    const ok = limitResponse(new Response('{"a":1}', { status: 201 }), 100);
    expect(ok.status).toBe(201);
    expect(await ok.json()).toEqual({ a: 1 });
    const empty = new Response(null, { status: 204 });
    expect(limitResponse(empty, 1)).toBe(empty);
  });
});
