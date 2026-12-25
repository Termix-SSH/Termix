import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "@/types/ui-types";
import {
  closePopouts,
  endPopout,
  openPopout,
  popoutTarget,
} from "@/shell/popout";

const share = {
  hostId: 7,
  sessionId: "s-1",
  protocol: "ssh",
  tabInstanceId: "i-1",
};

function tab(extra: Partial<Tab> = {}, target: unknown = share): Tab {
  return {
    id: "terminal-1",
    instanceId: "i-1",
    type: "terminal",
    label: "web-01",
    terminalRef: { current: { getShareTarget: () => target } },
    ...extra,
  } as Tab;
}

function fakeWindow() {
  const child = { closed: false, close: vi.fn(() => (child.closed = true)) };
  return child;
}

function say(source: unknown, origin = window.location.origin) {
  window.dispatchEvent(
    new MessageEvent("message", {
      source: source as Window,
      origin,
      data: { type: "termix:popout-ended" },
    }),
  );
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  closePopouts();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const target = { hostId: 7, sessionId: "s-1", instanceId: "i-1" };

describe("popoutTarget", () => {
  it("takes a connected terminal of a saved host", () => {
    expect(popoutTarget(tab())).toEqual(target);
  });

  it("leaves other tabs, split panes and unconnected terminals", () => {
    expect(popoutTarget(tab({ type: "files" }))).toBeNull();
    expect(popoutTarget(tab({ parentSplitTabId: "split-1" }))).toBeNull();
    expect(popoutTarget(tab({}, null))).toBeNull();
    expect(popoutTarget(tab({ terminalRef: undefined }))).toBeNull();
  });
});

describe("openPopout", () => {
  it("opens the terminal view for that session and no other data", () => {
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(fakeWindow() as unknown as Window);
    expect(openPopout(target, vi.fn())).toBe(true);
    const url = new URL(open.mock.calls[0][0] as string);
    expect(url.origin).toBe(window.location.origin);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      view: "terminal",
      popout: "1",
      hostId: "7",
      sessionId: "s-1",
      instanceId: "i-1",
    });
  });

  it("says when the browser blocked it", () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    expect(openPopout(target, vi.fn())).toBe(false);
  });

  it("reports a window closed with the session still going", () => {
    const child = fakeWindow();
    vi.spyOn(window, "open").mockReturnValue(child as unknown as Window);
    const onClosed = vi.fn();
    openPopout(target, onClosed);
    vi.advanceTimersByTime(600);
    expect(onClosed).not.toHaveBeenCalled();
    child.closed = true;
    vi.advanceTimersByTime(600);
    vi.advanceTimersByTime(600);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledWith(false);
  });

  it("reports an ended shell, but only from its own window", () => {
    const child = fakeWindow();
    vi.spyOn(window, "open").mockReturnValue(child as unknown as Window);
    const onClosed = vi.fn();
    openPopout(target, onClosed);
    say(window);
    say(child, "https://evil.example");
    child.closed = true;
    vi.advanceTimersByTime(600);
    expect(onClosed).toHaveBeenLastCalledWith(false);

    child.closed = false;
    openPopout(target, onClosed);
    say(child);
    child.closed = true;
    vi.advanceTimersByTime(600);
    expect(onClosed).toHaveBeenLastCalledWith(true);
  });

  it("closes every window without taking tabs back", () => {
    const child = fakeWindow();
    vi.spyOn(window, "open").mockReturnValue(child as unknown as Window);
    const onClosed = vi.fn();
    openPopout(target, onClosed);
    closePopouts();
    vi.advanceTimersByTime(600);
    expect(child.close).toHaveBeenCalled();
    expect(onClosed).not.toHaveBeenCalled();
  });
});

describe("endPopout", () => {
  it("tells the main window and closes", () => {
    const post = vi.fn();
    vi.stubGlobal("opener", { postMessage: post });
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    endPopout();
    expect(post).toHaveBeenCalledWith(
      { type: "termix:popout-ended" },
      window.location.origin,
    );
    expect(close).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
