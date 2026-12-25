import type Guacamole from "guacamole-common-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bindMonitorInput,
  holdPointer,
} from "@/features/remote-desktop/monitor-input";

afterEach(() => {
  document.body.innerHTML = "";
});

function pointerDown(pointerType = "mouse") {
  return Object.assign(new Event("pointerdown"), { pointerId: 4, pointerType });
}

describe("a drag past the window's edge", () => {
  function held(active = true) {
    const element = document.createElement("div");
    let captured = false;
    element.setPointerCapture = vi.fn(() => {
      captured = true;
    });
    element.hasPointerCapture = () => captured;
    const out = vi.fn();
    element.addEventListener("mouseout", out);
    const noteEdge = vi.fn();
    const stop = holdPointer(element, () => active, noteEdge);
    return { element, out, noteEdge, stop, letGo: () => (captured = false) };
  }

  it("keeps the button down until it is let go", () => {
    const { element, out, letGo, stop } = held();
    element.dispatchEvent(new MouseEvent("mouseout"));
    expect(out).toHaveBeenCalledOnce();
    element.dispatchEvent(pointerDown());
    element.dispatchEvent(new MouseEvent("mouseout"));
    expect(out).toHaveBeenCalledOnce();
    letGo();
    element.dispatchEvent(new MouseEvent("mouseout"));
    expect(out).toHaveBeenCalledTimes(2);
    stop();
    element.dispatchEvent(pointerDown());
    expect(element.setPointerCapture).toHaveBeenCalledOnce();
  });

  it("is only held for a mouse, and with more than one monitor", () => {
    const { element } = held();
    element.dispatchEvent(pointerDown("touch"));
    expect(element.setPointerCapture).not.toHaveBeenCalled();
    const one = held(false);
    one.element.dispatchEvent(pointerDown());
    expect(one.element.setPointerCapture).not.toHaveBeenCalled();
  });

  it("learns where the page is from the mouse", () => {
    const { element, noteEdge } = held();
    element.dispatchEvent(new MouseEvent("mousemove"));
    expect(noteEdge).toHaveBeenCalledOnce();
  });
});

describe("a monitor window's input", () => {
  function bound() {
    const element = document.createElement("canvas");
    document.body.append(element);
    const keys: [number, number][] = [];
    const input = {
      client: {
        sendKeyEvent: (pressed: number, keysym: number) =>
          keys.push([pressed, keysym]),
      } as unknown as Guacamole.Client,
      protocol: "rdp" as const,
      onPointer: vi.fn(),
      onPaste: vi.fn(),
      noteEdge: vi.fn(),
    };
    return { element, keys, input, stop: bindMonitorInput(element, input) };
  }

  it("sends keys, and lets go of them when the window loses focus", () => {
    const { element, keys, stop } = bound();
    expect(document.activeElement).toBe(element);
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Shift", keyCode: 16 }),
    );
    expect(keys).toEqual([[1, 0xffe1]]);
    window.dispatchEvent(new Event("blur"));
    expect(keys.at(-1)).toEqual([0, 0xffe1]);
    stop();
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Shift", keyCode: 16 }),
    );
    expect(keys).toHaveLength(2);
  });

  it("hands on the pointer and takes the focus with it", () => {
    const { element, input } = bound();
    element.blur();
    element.dispatchEvent(
      new MouseEvent("mousemove", { clientX: 12, clientY: 8 }),
    );
    expect(input.onPointer).toHaveBeenCalledWith(
      expect.objectContaining({ x: 12, y: 8 }),
    );
    expect(document.activeElement).toBe(element);
  });

  it("hands on a paste", () => {
    const { element, input, stop } = bound();
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(paste, { clipboardData: { getData: () => "hello" } });
    element.dispatchEvent(paste);
    expect(input.onPaste).toHaveBeenCalledWith(
      expect.objectContaining({ text: "hello" }),
      expect.anything(),
      undefined,
    );
    expect(document.querySelectorAll("textarea")).toHaveLength(1);
    stop();
    expect(document.querySelectorAll("textarea")).toHaveLength(0);
  });
});
