import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getLoginRules: vi.fn(),
  reportActivity: vi.fn(async () => {}),
}));
vi.mock("@/api/login-security-api", () => api);
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { IdleSignOut } from "@/auth/IdleSignOut";

const KEY = "termix.loginSecurity.lastActive";
const MINUTE = 60_000;

const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

async function start(minutes: number) {
  api.getLoginRules.mockResolvedValue({ idleTimeoutMinutes: minutes });
  const signOut = vi.fn();
  render(<IdleSignOut onSignOut={signOut} />);
  await pass(0);
  return signOut;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("IdleSignOut", () => {
  it("does nothing without the rule or when it cannot be read", async () => {
    const signOut = await start(0);
    await pass(60 * MINUTE);
    expect(signOut).not.toHaveBeenCalled();
    cleanup();
    api.getLoginRules.mockRejectedValue(new Error("offline"));
    render(<IdleSignOut onSignOut={signOut} />);
    await pass(60 * MINUTE);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("warns in the last minute, then signs out once", async () => {
    const signOut = await start(5);
    await pass(4 * MINUTE - 2000);
    expect(screen.queryByText("auth.idle.title")).toBeNull();
    await pass(4000);
    expect(screen.getByText("auth.idle.title")).toBeTruthy();
    // Moving the mouse past the notice does not answer it.
    fireEvent.pointerMove(window);
    await pass(MINUTE);
    expect(signOut).toHaveBeenCalledOnce();
    await pass(MINUTE);
    expect(signOut).toHaveBeenCalledOnce();
  });

  it("stays signed in on Stay and tells the server", async () => {
    const signOut = await start(5);
    await pass(4 * MINUTE + 2000);
    fireEvent.click(screen.getByText("auth.idle.stay"));
    await pass(1000);
    expect(screen.queryByText("auth.idle.title")).toBeNull();
    expect(api.reportActivity).toHaveBeenCalled();
    await pass(3 * MINUTE);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("counts what the person does and reports it now and then", async () => {
    const signOut = await start(5);
    for (let minute = 0; minute < 10; minute++) {
      await pass(MINUTE);
      fireEvent.keyDown(window, { key: "a" });
      await pass(1000);
    }
    expect(signOut).not.toHaveBeenCalled();
    expect(screen.queryByText("auth.idle.title")).toBeNull();
    const calls = api.reportActivity.mock.calls.length;
    expect(calls).toBeGreaterThan(5);
    expect(calls).toBeLessThan(12);
  });

  it("stays signed in while another tab is busy", async () => {
    const signOut = await start(5);
    await pass(4 * MINUTE + 2000);
    expect(screen.getByText("auth.idle.title")).toBeTruthy();
    localStorage.setItem(KEY, String(Date.now()));
    await pass(1000);
    expect(screen.queryByText("auth.idle.title")).toBeNull();
    // A clock set back must not leave a time that never runs out.
    localStorage.setItem(KEY, String(Date.now() + 90 * MINUTE));
    await pass(6 * MINUTE);
    expect(signOut).toHaveBeenCalledOnce();
  });
});
