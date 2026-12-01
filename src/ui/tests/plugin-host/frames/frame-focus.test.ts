import { afterEach, describe, expect, it, vi } from "vitest";
import {
  settleFrameFocus,
  watchFrameFocus,
} from "@/plugin-host/frames/frame-focus";
import {
  resetSharedState,
  setSharedState,
} from "@/plugin-host/frames/frame-state";

function frame(shown: boolean, tab = true): HTMLIFrameElement {
  const element = document.createElement("iframe");
  element.setAttribute("data-plugin-frame", "ssh-terminal");
  if (tab) element.setAttribute("data-frame-tab", "");
  element.checkVisibility = () => shown;
  document.body.appendChild(element);
  return element;
}

afterEach(() => {
  document.body.innerHTML = "";
  resetSharedState();
  vi.useRealTimers();
});

describe("frame focus on tab switch", () => {
  it("takes the keyboard from a hidden tab and gives it to the shown one", () => {
    const old = frame(false);
    const shown = frame(true);
    old.focus();
    expect(document.activeElement).toBe(old);
    settleFrameFocus();
    expect(document.activeElement).toBe(shown);
  });

  it("only lets go when split panes leave no single tab to pick", () => {
    const old = frame(false);
    frame(true);
    frame(true);
    old.focus();
    // jsdom keeps focus on a blurred iframe; browsers move it to the page.
    const blur = vi.spyOn(old, "blur");
    settleFrameFocus();
    expect(blur).toHaveBeenCalled();
    expect(document.activeElement).toBe(old);
  });

  it("leaves a shown frame or a shell control alone", () => {
    const shown = frame(true);
    const other = frame(true, false);
    other.focus();
    settleFrameFocus();
    expect(document.activeElement).toBe(other);
    const button = document.createElement("button");
    document.body.appendChild(button);
    button.focus();
    settleFrameFocus();
    expect(document.activeElement).toBe(button);
    expect(shown).not.toBe(document.activeElement);
  });

  it("runs after the active tab changes", () => {
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    });
    const stop = watchFrameFocus();
    const old = frame(false);
    const shown = frame(true);
    old.focus();
    setSharedState({ activeTabId: "tab-2" });
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
    expect(document.activeElement).toBe(shown);
    stop();
  });
});
