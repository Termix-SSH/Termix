import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useConnectionRetry } from "@/app-api/connection-retry";

const refused = {
  message: "Failed to connect to SSH: Connection failed",
  connectionLogs: [
    { type: "info", message: "Using password authentication" },
    {
      type: "error",
      message:
        "Authentication failed: All configured authentication methods failed",
    },
  ],
};

describe("useConnectionRetry", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const start = (failure: unknown) => {
    const connect = vi.fn(async () => {
      throw failure;
    });
    const hook = renderHook(
      ({ enabled }) => useConnectionRetry({ connect, enabled }),
      { initialProps: { enabled: true } },
    );
    return { connect, hook };
  };
  const wait = (ms: number) =>
    act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it("tries again after a host that does not answer", async () => {
    const { connect, hook } = start(new Error("connect ECONNREFUSED"));
    await wait(0);
    expect(hook.result.current.nextRetryInMs).toBeGreaterThan(0);
    await wait(9000);
    expect(connect.mock.calls.length).toBeGreaterThan(1);
  });

  it("waits for the person when the host key has to be checked", async () => {
    const { connect, hook } = start({
      message: "Request failed with status code 409",
      connectionLogs: [
        {
          type: "error",
          message:
            "Failed to start metrics: This host's key is not trusted yet.",
        },
      ],
    });
    await wait(60000);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(hook.result.current.status).toBe("disconnected");
  });

  it("does not repeat a refused login, also when the tab shows again", async () => {
    const { connect, hook } = start(refused);
    await wait(60000);
    hook.rerender({ enabled: false });
    hook.rerender({ enabled: true });
    await wait(60000);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toMatchObject({
      status: "disconnected",
      attempt: 0,
      nextRetryInMs: null,
    });

    await act(async () => hook.result.current.retryNow());
    expect(connect).toHaveBeenCalledTimes(2);
  });
});
