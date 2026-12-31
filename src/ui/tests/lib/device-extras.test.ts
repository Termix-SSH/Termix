import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  lastHostId,
  rememberLastHost,
  useDeviceExtras,
} from "@/lib/device-extras";
import { setKeepScreenOn } from "@/lib/wake-lock";

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("what this device asks for", () => {
  it("loads nothing until something is turned on, then stays", () => {
    const { result } = renderHook(() => useDeviceExtras());
    expect(result.current).toBe(false);
    act(() => setKeepScreenOn(true));
    expect(result.current).toBe(true);
    act(() => setKeepScreenOn(false));
    expect(result.current).toBe(true);
  });

  it.each([
    [() => localStorage.setItem("termix.browserAlerts", "true")],
    [() => sessionStorage.setItem("termix.openLink", "{}")],
  ])("loads at once for alerts or a shortcut", (set) => {
    set();
    expect(renderHook(() => useDeviceExtras()).result.current).toBe(true);
  });

  it("remembers the last saved host, not a quick connect", () => {
    rememberLastHost(5);
    rememberLastHost("quick-connect-123");
    rememberLastHost(undefined);
    expect(lastHostId()).toBe("5");
  });
});
