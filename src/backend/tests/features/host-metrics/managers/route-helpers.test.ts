import express from "express";
import { describe, expect, it, vi } from "vitest";
import { guardedHandler } from "../../../../features/host-metrics/managers/route-helpers.js";
import { createLogger } from "../../../../features/shared/logger.js";

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

async function answerFor(error: unknown) {
  const app = express();
  app.get(
    "/:id",
    guardedHandler(createLogger(log as never), "op", () =>
      Promise.reject(error),
    ),
  );
  const server = app.listen(0);
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/1`);
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
  }
}

describe("a failed manager action", () => {
  it("shows what the host said as a 422", async () => {
    expect(await answerFor(new Error("Unit foo.service not found"))).toEqual({
      status: 422,
      body: { error: "Unit foo.service not found" },
    });
  });

  it("keeps the text of a bug in the log only", async () => {
    expect(await answerFor(new TypeError("x is undefined"))).toEqual({
      status: 500,
      body: { error: "Operation failed" },
    });
    expect(log.error.mock.lastCall?.[0]).toContain("x is undefined");
  });
});
