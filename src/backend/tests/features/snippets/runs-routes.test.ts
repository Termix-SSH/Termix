import { describe, expect, it } from "vitest";
import type { Router } from "express";
import { registerRunsRoutes } from "../../../features/snippets/runs-routes.js";
import type { RunStore } from "../../../features/snippets/runs.js";
import type { FeatureContext } from "../../../features/types.js";

describe("GET /runs", () => {
  it("leaves each host's output to the run that is read on its own", () => {
    const run = {
      id: "r1",
      hosts: [
        { hostId: 1, state: "failed", output: "secret plans", error: "boom" },
      ],
    };
    const handlers = new Map<string, (req: unknown, res: unknown) => void>();
    const router = {
      post: () => {},
      get: (path: string, handler: (req: unknown, res: unknown) => void) =>
        handlers.set(path, handler),
    } as unknown as Router;
    registerRunsRoutes(
      router,
      {} as never,
      { currentActor: () => "user-1" } as unknown as FeatureContext,
      undefined,
      { list: () => [run], get: () => run } as unknown as RunStore,
    );
    const answer = (path: string) => {
      let body: any;
      handlers.get(path)!(
        { params: { id: "r1" } },
        { json: (value: unknown) => (body = value) },
      );
      return body;
    };

    expect(answer("/runs").runs[0].hosts[0]).toEqual({
      hostId: 1,
      state: "failed",
      output: "",
      error: null,
    });
    expect(answer("/runs/:id").hosts[0].output).toBe("secret plans");
  });
});
