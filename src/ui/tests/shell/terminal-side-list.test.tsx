import { afterEach, describe, expect, it, vi } from "vitest";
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
    fireEvent.click(screen.getAllByRole("radio", { name: "b.title" })[0]);
    expect(getCompanionState("t1").openId).toBe("b");
    expect(screen.getByText("panel b")).toBeTruthy();
    act(() => toggleCompanion(tab(), "b"));
    expect(getCompanionState("t1").openId).toBeNull();
  });

  it("switches between History, Macros and Snippets at one width", () => {
    const list = (id: string, size?: number) =>
      registerCompanionDef({
        id,
        titleKey: `${id}.title`,
        component: () => <div>{id} list</div>,
        Defaults: size
          ? ({ onValue }) => {
              onValue({ size });
              return null;
            }
          : undefined,
      });
    list("history");
    list("macros");
    list("snippets", 360);
    render(
      <TerminalSideList tab={tab()} isVisible>
        <div>content</div>
      </TerminalSideList>,
    );
    act(() => toggleCompanion(tab(), "history"));
    const width = () =>
      (
        screen
          .getByText(`${getCompanionState("t1").openId} list`)
          .closest("[data-surface], div[style]") as HTMLElement | null
      )?.closest("div[style]") as HTMLElement;
    expect(width().style.width).toBe("360px");
    for (const id of ["macros", "snippets", "history"]) {
      fireEvent.click(screen.getAllByRole("radio", { name: `${id}.title` })[0]);
      expect(getCompanionState("t1").openId).toBe(id);
      expect(screen.getByText(`${id} list`)).toBeTruthy();
      expect(width().style.width).toBe("360px");
    }
  });

  it("resizes with the shared handle and saves the size once", () => {
    registerCompanionDef({
      id: "a",
      titleKey: "a.title",
      component: () => <div>panel a</div>,
    });
    const box = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        const width = this.hasAttribute("data-side-list-open") ? 300 : 1000;
        return { width, height: 600 } as DOMRect;
      });
    render(
      <TerminalSideList tab={tab()} isVisible>
        <div>content</div>
      </TerminalSideList>,
    );
    act(() => toggleCompanion(tab(), "a"));
    const handle = screen.getByRole("separator", { name: "companion.resize" });
    expect(handle.dataset.slot).toBe("split-handle");
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(getCompanionState("t1").size).toBe(310);
    fireEvent.keyDown(handle, { key: "ArrowRight", shiftKey: true });
    expect(getCompanionState("t1").size).toBe(260);
    fireEvent.doubleClick(handle);
    expect(getCompanionState("t1").size).toBeUndefined();
    box.mockRestore();
  });

  it("offers many lists in one select, so the open one always shows", () => {
    for (let i = 0; i < 4; i++) {
      registerCompanionDef({
        id: `c${i}`,
        titleKey: `c${i}.title`,
        component: () => <div>{`panel ${i}`}</div>,
      });
    }
    render(
      <TerminalSideList tab={tab()} isVisible>
        <div>content</div>
      </TerminalSideList>,
    );
    act(() => toggleCompanion(tab(), "c0"));
    expect(screen.queryByRole("radiogroup")).toBeNull();
    const pick = screen.getByRole("combobox", { name: "companion.switch" });
    expect(pick.textContent).toContain("c0.title");
    fireEvent.click(pick);
    fireEvent.click(screen.getByRole("option", { name: "c2.title" }));
    expect(getCompanionState("t1").openId).toBe("c2");
  });

  it("scrolls the tab strip instead of growing past the list", () => {
    for (let i = 0; i < 3; i++) {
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
    const strip = screen.getAllByRole("radiogroup")[0].parentElement!;
    expect(strip.className).toContain("min-w-0");
    expect(strip.className).toContain("overflow-x-auto");
    for (const label of screen.getAllByRole("radio")) {
      expect(label.className).toContain("whitespace-nowrap");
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
