import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TAB_TITLE_WIDTH,
  readTabTitleWidth,
  saveTabTitleWidth,
  tabTitleMaxPx,
} from "@/features/classic-layout/shell/tab-title-width";

afterEach(() => localStorage.removeItem("tabTitleMaxWidth"));

describe("tab title width", () => {
  it("defaults to medium", () => {
    expect(readTabTitleWidth()).toBe(DEFAULT_TAB_TITLE_WIDTH);
    expect(tabTitleMaxPx(DEFAULT_TAB_TITLE_WIDTH)).toBe(200);
  });

  it("ignores a saved value it does not know", () => {
    localStorage.setItem("tabTitleMaxWidth", "huge");
    expect(readTabTitleWidth()).toBe("medium");
  });

  it("saves the choice and tells open tab bars", () => {
    const changed = vi.fn();
    window.addEventListener("tabTitleMaxWidthChanged", changed);
    saveTabTitleWidth("none");
    window.removeEventListener("tabTitleMaxWidthChanged", changed);
    expect(readTabTitleWidth()).toBe("none");
    expect(tabTitleMaxPx("none")).toBeNull();
    expect(changed).toHaveBeenCalledOnce();
  });
});
