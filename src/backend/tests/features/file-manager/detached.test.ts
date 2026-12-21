import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bindDetached,
  resetDetachedForTests,
  runDetached,
} from "../../../features/file-manager/detached.js";

// Stands in for the plugin runtime's store of the request token.
const als = new AsyncLocalStorage<{ token: string }>();

afterEach(() => resetDetachedForTests());

describe("runDetached (#63)", () => {
  it("drops the request's token for work that outlives it", async () => {
    bindDetached();
    const seen = await als.run({ token: "request" }, async () => {
      expect(als.getStore()?.token).toBe("request");
      return runDetached(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        return als.getStore()?.token;
      });
    });
    expect(seen).toBeUndefined();
  });

  it("keeps the context activate ran in", () => {
    als.run({ token: "activate" }, () => bindDetached());
    const seen = als.run({ token: "request" }, () =>
      runDetached(() => als.getStore()?.token),
    );
    expect(seen).toBe("activate");
  });

  it("just runs the work before activate", () => {
    expect(runDetached(() => 7)).toBe(7);
  });
});

describe("startHostTransfer (#63)", () => {
  it("runs the copy outside the request that started it", async () => {
    const { startHostTransfer } =
      await import("../../../features/file-manager/transfer-engine.js");
    const { setPluginCtx } =
      await import("../../../features/file-manager/plugin-ctx.js");
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    setPluginCtx({ log } as never);
    bindDetached();
    let seen: string | undefined = "not called";
    const opened = new Promise<void>((resolve) => {
      const deps = {
        sshSessions: {},
        getSessionSftp: async () => ({}),
        execChannel: () => {},
        verifySessionOwnership: () => true,
        openDedicatedTransferSession: async () => {
          seen = als.getStore()?.token;
          resolve();
          throw new Error("stop here");
        },
        closeDedicatedTransferSession: () => {},
      };
      als.run({ token: "request" }, () =>
        startHostTransfer(deps as never, {
          sourceSessionId: "a",
          sourcePaths: ["/big.iso"],
          destSessionId: "b",
          destPath: "/dst",
          move: true,
          userId: "u",
        }),
      );
    });
    await opened;
    expect(seen).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 20));
    setPluginCtx(null);
  });
});
