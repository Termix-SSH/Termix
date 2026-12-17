import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Tab } from "@/types/ui-types";
import {
  arrangeCompanions,
  companionApplies,
  getCompanionState,
  registerCompanionDef,
  registerCompanionLayoutDef,
  resetCompanionLayouts,
  resetCompanions,
  resetCompanionStates,
  toggleCompanion,
} from "../../shell/terminal-side-list";
import { TerminalSideList } from "../../shell/TerminalSideList";

const tab = (extra: Partial<Tab> = {}) =>
  ({
    id: "t1",
    type: "terminal",
    label: "box",
    host: { id: 1 },
    ...extra,
  }) as unknown as Tab;

afterEach(() => {
  resetCompanions();
  resetCompanionStates();
});

describe("companions", () => {
  it("applies by tab type and host", () => {
    const def = {
      id: "a",
      component: () => null,
      tabTypes: ["terminal"],
    };
    expect(companionApplies(def, tab())).toBe(true);
    expect(companionApplies(def, tab({ type: "files" }))).toBe(false);
    expect(companionApplies(def, tab({ host: undefined }))).toBe(false);
  });

  it("treats a when that throws as not applying", () => {
    const def = {
      id: "a",
      component: () => null,
      when: () => {
        throw new Error("boom");
      },
    };
    expect(companionApplies(def, tab())).toBe(false);
  });

  it("toggles open and closed, defaulting to the first match", () => {
    registerCompanionDef({ id: "a", component: () => null });
    toggleCompanion(tab());
    expect(getCompanionState("t1").openId).toBe("a");
    toggleCompanion(tab(), "a");
    expect(getCompanionState("t1").openId).toBeNull();
  });

  it("renders only the tab when nothing applies", () => {
    render(
      <TerminalSideList tab={tab()} isVisible>
        <div>content</div>
      </TerminalSideList>,
    );
    expect(screen.getByText("content")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens from the menu, keeps the tab mounted and switches by tab", () => {
    registerCompanionDef({
      id: "a",
      titleKey: "a.title",
      component: () => <div>panel a</div>,
    });
    registerCompanionDef({
      id: "b",
      titleKey: "b.title",
      component: () => <div>panel b</div>,
    });
    render(
      <TerminalSideList tab={tab()} isVisible>
        <div>content</div>
      </TerminalSideList>,
    );
    expect(screen.queryByText("panel a")).toBeNull();
    act(() => toggleCompanion(tab(), "a"));
    expect(screen.getByText("panel a")).toBeTruthy();
    expect(screen.getByText("content")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("tab", { name: "b.title" })[0]);
    expect(getCompanionState("t1").openId).toBe("b");
    expect(screen.getByText("panel b")).toBeTruthy();
    act(() => toggleCompanion(tab(), "b"));
    expect(getCompanionState("t1").openId).toBeNull();
  });

  it("scrolls the tab strip instead of growing past the list", () => {
    for (let i = 0; i < 30; i++) {
      registerCompanionDef({
        id: `c${i}`,
        titleKey: `c${i}.title`,
        component: () => null,
      });
    }
    render(
      <TerminalSideList tab={tab()} isVisible>
        <div>content</div>
      </TerminalSideList>,
    );
    act(() => toggleCompanion(tab(), "c0"));
    const strip = screen.getAllByRole("tablist")[0];
    expect(strip.className).toContain("min-w-0");
    expect(strip.className).toContain("overflow-x-auto");
    for (const label of screen.getAllByRole("tab")) {
      expect(label.className).toContain("whitespace-nowrap");
      expect(label.className).toContain("shrink-0");
    }
  });
});

describe("companion layout", () => {
  it("hides a companion and the whole bar by host layout", () => {
    registerCompanionLayoutDef({
      id: "layout",
      tabTypes: ["terminal"],
      resolve: (host) =>
        (host as unknown as { off?: boolean }).off
          ? { enabled: false }
          : { hidden: ["b"] },
    });
    const a = { id: "a", component: () => null };
    const b = { id: "b", component: () => null };
    expect(companionApplies(a, tab())).toBe(true);
    expect(companionApplies(b, tab())).toBe(false);
    expect(
      companionApplies(a, tab({ host: { id: 1, off: true } as never })),
    ).toBe(false);
    resetCompanionLayouts();
    expect(companionApplies(b, tab())).toBe(true);
  });

  it("orders by the saved list and keeps unknown ones after", () => {
    const defs = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(arrangeCompanions(defs, ["c", "a"]).map((d) => d.id)).toEqual([
      "c",
      "a",
      "b",
    ]);
    expect(arrangeCompanions(defs, undefined)).toBe(defs);
  });
});
