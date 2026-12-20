import { describe, it, expect, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { usePaneWidth } from "@/features/file-manager/hooks/usePaneWidth";

const KEY = "test:pane-width";

const opts = { storageKey: KEY, defaultWidth: 224, minWidth: 160 };

describe("usePaneWidth", () => {
  beforeEach(() => localStorage.clear());

  it("starts at the default and restores a stored width", () => {
    expect(renderHook(() => usePaneWidth(opts)).result.current.width).toBe(224);
    localStorage.setItem(KEY, "300");
    expect(renderHook(() => usePaneWidth(opts)).result.current.width).toBe(300);
    localStorage.setItem(KEY, "10"); // below min → ignored
    expect(renderHook(() => usePaneWidth(opts)).result.current.width).toBe(224);
  });

  it("follows the drag, clamps to the minimum, and persists on release", () => {
    const { result } = renderHook(() => usePaneWidth(opts));
    act(() => result.current.resize(60));
    expect(result.current.width).toBe(284);
    act(() => result.current.resize(-360));
    expect(result.current.width).toBe(160);
    act(() => result.current.finishResize());
    expect(localStorage.getItem(KEY)).toBe("160");
  });

  it("resets to the default", () => {
    localStorage.setItem(KEY, "300");
    const { result } = renderHook(() => usePaneWidth(opts));
    act(() => result.current.resetWidth());
    expect(result.current.width).toBe(224);
    expect(localStorage.getItem(KEY)).toBe("224");
  });
});
