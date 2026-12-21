import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
afterEach(() => vi.useRealTimers());

import { invokeAction } from "@/app-api";
vi.mock("@/app-api", async (original) => ({
  ...(await original<object>()),
  invokeAction: vi.fn(async () => "startup"),
}));
it.each([true, false, undefined, "true"])(
  "runs setup only for a fresh shell (%s)",
  async (newSession) => {
    vi.useFakeTimers();
    vi.mocked(invokeAction).mockClear();
    const { session, message, socket } = fixture({
      sshOptions: { environmentVariables: [{ key: "TERM", value: "xterm" }] },
    });
    session.env.config.autoMosh = true;
    session.env.config.moshCommand = "mosh";
    message("connected", { newSession });
    await vi.advanceTimersByTimeAsync(101);
    expect(vi.mocked(invokeAction).mock.calls.length).toBe(
      newSession === true ? 1 : 0,
    );
    expect(
      socket.send.mock.calls.map(([frame]) => JSON.parse(frame).data),
    ).toEqual(
      newSession === true
        ? ['export TERM="xterm"\n', "startup\n", "mosh\n"]
        : [],
    );
  },
);
