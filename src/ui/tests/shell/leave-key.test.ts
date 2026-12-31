import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";

const toast = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { watchLeaveKey } from "@/shell/leave-key";

const t = ((key: string, values?: { keys: string }) =>
  `${key}:${values?.keys}`) as never;
let stop = () => {};
const el = (id: string) => document.getElementById(id)!;
const press = () =>
  fireEvent.keyDown(document.activeElement!, {
    code: "F6",
    key: "F6",
    ctrlKey: true,
    shiftKey: true,
  });

beforeEach(() => {
  document.body.innerHTML = `
    <aside id="termix-sidebar" tabindex="-1"><button id="host">Host</button></aside>
    <main id="termix-content" tabindex="-1">
      <button role="tab" aria-selected="true" id="tab">Terminal</button>
      <button id="more">More</button>
      <div><textarea class="xterm-helper-textarea" id="term"></textarea></div>
      <button id="after">After</button>
    </main>`;
  // jsdom lays nothing out, and leave-key only looks at what is on screen.
  Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
  toast.info.mockClear();
  stop = watchLeaveKey(t);
});
afterEach(() => stop());

describe("the key out of a terminal", () => {
  it("goes to the open tool, then the sidebar, then back in", () => {
    const seen = vi.fn();
    el("term").addEventListener("keydown", seen);
    el("term").focus();
    press();
    expect(seen).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(el("tab"));
    press();
    expect(document.activeElement).toBe(el("termix-sidebar"));
    press();
    expect(document.activeElement).toBe(el("term"));
  });

  it("uses the control before the terminal when there are no tools", () => {
    el("tab").remove();
    el("term").focus();
    press();
    expect(document.activeElement).toBe(el("more"));
  });

  it("says the key once, only when Tab leads in", () => {
    el("term").focus();
    expect(toast.info).not.toHaveBeenCalled();
    expect(el("term").getAttribute("aria-description")).toContain(
      "Ctrl+Shift+F6",
    );
    for (let times = 0; times < 2; times++) {
      el("more").focus();
      fireEvent.keyDown(el("more"), { key: "Tab" });
      el("term").focus();
    }
    expect(toast.info).toHaveBeenCalledTimes(1);
  });
});
