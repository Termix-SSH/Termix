import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTabStageStore } from "@/shell/stage/tab-stage-store";
import type { Tab } from "@/types/ui-types";

describe("tab stage store", () => {
  it("gives a tab a box nothing inside can scroll", () => {
    const node = createTabStageStore().getNode("settings", false);
    expect(node.style.overflow).toBe("clip");
  });

  it("keeps one box per tab", () => {
    const store = createTabStageStore();
    expect(store.getNode("a", false)).toBe(store.getNode("a", false));
    expect(store.getNode("a", false)).not.toBe(store.getNode("b", false));
  });
});

function makeTab(id: string): Tab {
  return { id, instanceId: id, type: "probe", label: id, openedAt: 0 };
}

let wrapper: HTMLDivElement;

beforeEach(() => {
  wrapper = document.createElement("div");
  document.body.appendChild(wrapper);
});

afterEach(() => {
  document.body.removeChild(wrapper);
});

function setup() {
  const store = createTabStageStore();
  const normalViewEl = document.createElement("div");
  const paneEl = document.createElement("div");
  wrapper.appendChild(normalViewEl);
  wrapper.appendChild(paneEl);
  store.setNormalView(normalViewEl);
  store.setPaneEl("p1", paneEl);
  const tab = makeTab("t1");
  const node = store.getNode("t1", false);
  // Place into normalView first so node.isConnected is true before any pane move
  store.place([tab], "t1", new Map(), () => false);
  return { store, normalViewEl, paneEl, tab, node };
}

describe("moveInto: pane entry", () => {
  it("calls moveBefore(node, null) and never appendChild when both connected", () => {
    const { store, paneEl, tab, node } = setup();
    const moveBefore = vi.fn((n: Node, ref: Node | null) =>
      paneEl.insertBefore(n, ref),
    );
    (paneEl as unknown as Record<string, unknown>).moveBefore = moveBefore;
    const appendSpy = vi.spyOn(paneEl, "appendChild");
    store.place([tab], "t1", new Map([["t1", "p1"]]), () => false);
    expect(moveBefore).toHaveBeenCalledWith(node, null);
    expect(appendSpy).not.toHaveBeenCalled();
    expect(node.isConnected).toBe(true);
  });

  it("falls back to appendChild when moveBefore absent", () => {
    const { store, paneEl, tab } = setup();
    Object.defineProperty(paneEl, "moveBefore", { value: undefined });
    const appendSpy = vi.spyOn(paneEl, "appendChild");
    store.place([tab], "t1", new Map([["t1", "p1"]]), () => false);
    expect(appendSpy).toHaveBeenCalled();
  });

  it("falls back to appendChild when moveBefore throws", () => {
    const { store, paneEl, tab } = setup();
    (paneEl as unknown as Record<string, unknown>).moveBefore = vi.fn(() => {
      throw new Error("not supported");
    });
    const appendSpy = vi.spyOn(paneEl, "appendChild");
    store.place([tab], "t1", new Map([["t1", "p1"]]), () => false);
    expect(appendSpy).toHaveBeenCalled();
  });
});

describe("setPaneEl(id, null): pane close", () => {
  it("calls moveBefore on normalView, verifies pinned sizes at entry, stays connected", () => {
    const { store, normalViewEl, paneEl, tab, node } = setup();
    store.place([tab], "t1", new Map([["t1", "p1"]]), () => false);
    Object.defineProperty(paneEl, "offsetWidth", {
      value: 400,
      configurable: true,
    });
    Object.defineProperty(paneEl, "offsetHeight", {
      value: 300,
      configurable: true,
    });

    // Capture state at the point moveBefore is called — do not assert inside the mock
    // because a thrown AssertionError would be caught by moveInto's try-catch and
    // incorrectly trigger the appendChild fallback.
    let entryConnected = false;
    let entryParent: Element | null = null;
    let entryWidth = "";
    let entryInsetHasAuto = false;

    const moveBefore = vi.fn((n: Node, ref: Node | null) => {
      entryConnected = n.isConnected;
      entryParent = (n as HTMLElement).parentElement;
      entryWidth = (n as HTMLElement).style.width;
      entryInsetHasAuto = (n as HTMLElement).style.inset.includes("auto");
      normalViewEl.insertBefore(n, ref);
    });
    (normalViewEl as unknown as Record<string, unknown>).moveBefore =
      moveBefore;
    const appendSpy = vi.spyOn(normalViewEl, "appendChild");

    store.setPaneEl("p1", null);

    expect(moveBefore).toHaveBeenCalledWith(node, null);
    expect(appendSpy).not.toHaveBeenCalled();
    paneEl.remove();
    expect(node.parentElement).toBe(normalViewEl);
    expect(node.style.height).toBe("300px");
    expect(entryConnected).toBe(true);
    expect(entryParent).toBe(paneEl);
    expect(entryWidth).toBe("400px");
    expect(entryInsetHasAuto).toBe(true); // pinSize sets "0 auto auto 0"
    expect(node.isConnected).toBe(true);
    expect(node.style.width).toBe("400px");
  });

  it("falls back to appendChild on normalView when moveBefore absent", () => {
    const { store, normalViewEl, tab } = setup();
    store.place([tab], "t1", new Map([["t1", "p1"]]), () => false);
    Object.defineProperty(normalViewEl, "moveBefore", { value: undefined });
    const appendSpy = vi.spyOn(normalViewEl, "appendChild");
    store.setPaneEl("p1", null);
    expect(appendSpy).toHaveBeenCalled();
  });

  it("falls back to appendChild on normalView when moveBefore throws", () => {
    const { store, normalViewEl, tab } = setup();
    store.place([tab], "t1", new Map([["t1", "p1"]]), () => false);
    (normalViewEl as unknown as Record<string, unknown>).moveBefore = vi.fn(
      () => {
        throw new Error("not supported");
      },
    );
    const appendSpy = vi.spyOn(normalViewEl, "appendChild");
    store.setPaneEl("p1", null);
    expect(appendSpy).toHaveBeenCalled();
  });
});

describe("unpinSize", () => {
  it("unpins when tab becomes active inline", () => {
    const { store, tab, node } = setup();
    node.style.inset = "0 auto auto 0";
    node.style.width = "200px";
    store.place([tab], "t1", new Map(), () => false);
    expect(node.style.width).toBe("");
    expect(node.style.inset).not.toContain("auto");
  });

  it("unpins when tab is placed into pane", () => {
    const { store, tab, node } = setup();
    node.style.inset = "0 auto auto 0";
    node.style.width = "400px";
    store.place([tab], "t1", new Map([["t1", "p1"]]), () => false);
    expect(node.style.width).toBe("");
    expect(node.style.inset).not.toContain("auto");
  });
});
