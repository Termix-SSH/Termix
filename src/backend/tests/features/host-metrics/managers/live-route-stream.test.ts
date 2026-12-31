import { describe, expect, it, vi } from "vitest";

const sample = vi.hoisted(() => vi.fn());
vi.mock(
  "../../../../features/host-metrics/managers/live-stream.js",
  async (orig) => ({
    ...(await orig<object>()),
    createSamplers: () => sample,
  }),
);
import { registerLiveRoutes } from "../../../../features/host-metrics/managers/live.js";
import { AccessDeniedError } from "../../../../features/host-metrics/managers/route-helpers.js";
import { LiveUnsupportedError } from "../../../../features/host-metrics/managers/live-stream.js";

const runOnHost = vi.fn(
  async (_id: number, _l: string, fn: (...a: unknown[]) => unknown) =>
    fn({}, { id: 1, actorId: "u" }),
);
const assertAccess = vi.fn(async () => "u");

async function call(query: Record<string, string>, minMs = 500) {
  let handler: (req: unknown, res: unknown) => Promise<void>;
  const app = {
    get: (_p: string, ...h: Array<(...a: never[]) => unknown>) => {
      handler = h[h.length - 1] as never;
    },
  };
  registerLiveRoutes(
    app as never,
    {
      validateHostId: (_q: unknown, _r: unknown, n: () => void) => n(),
      liveConfig: async () => ({ enabled: true, minSeconds: minMs / 1000 }),
      runOnHost,
      assertAccess,
      log: { error: vi.fn() },
    } as never,
  );
  const res: Record<string, unknown> & { locals: Record<string, unknown> } = {
    locals: { liveMinMs: minMs },
    status: vi.fn(() => res),
    json: vi.fn(() => res),
  };
  await handler!({ params: { id: "1" }, query, res }, res);
  return res;
}

describe("live route ?stream", () => {
  it("clamps ms to [min, 5000] and reports minIntervalS", async () => {
    sample.mockResolvedValue({ cores: [] });
    for (const [ms, want] of [
      ["100", 500],
      ["1000", 1000],
      ["99999", 5000],
    ] as const) {
      sample.mockClear();
      const res = await call({ stream: "1", ms });
      expect(sample).toHaveBeenCalledWith(1, want);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ minIntervalS: 0.5 }),
      );
    }
  });

  it("keeps an admin minimum above 5s", async () => {
    sample.mockResolvedValue({ cores: [] });
    sample.mockClear();
    await call({ stream: "1", ms: "99999" }, 10_000);
    expect(sample).toHaveBeenCalledWith(1, 10_000);
  });

  it("does not hold a pooled connection while the stream starts", async () => {
    sample.mockResolvedValue({ cores: [] });
    runOnHost.mockClear();
    assertAccess.mockClear();
    const res = await call({ stream: "1" });
    expect(assertAccess).toHaveBeenCalledWith(1, "connect");
    expect(runOnHost).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ cores: [] }),
    );
  });

  it("answers a host without live support as a plain unsupported reply", async () => {
    sample.mockRejectedValueOnce(new LiveUnsupportedError());
    const res = await call({ stream: "1", nowait: "1" });
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      unsupported: true,
      minIntervalS: 0.5,
    });
  });

  it("refuses a stream without access", async () => {
    sample.mockClear();
    assertAccess.mockRejectedValueOnce(new AccessDeniedError());
    const res = await call({ stream: "1" });
    expect(sample).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
