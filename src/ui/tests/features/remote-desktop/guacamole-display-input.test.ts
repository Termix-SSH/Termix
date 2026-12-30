import { afterEach, describe, expect, it, vi } from "vitest";
import { bindDisplayInput } from "@/features/remote-desktop/guacamole-display-input";

afterEach(() => document.body.replaceChildren());

describe("bindDisplayInput", () => {
  it("sends a Korean toggle key once, without the keyboard seeing it too", () => {
    const element = document.createElement("div");
    document.body.appendChild(element);
    const input = bindDisplayInput({
      element,
      touchMode: null,
      monitors: undefined,
      sendMouseState: vi.fn(),
      onFocusChange: vi.fn(),
    });
    const down = vi.fn();
    input.keyboard.onkeydown = down;
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "HangulMode", bubbles: true }),
    );
    expect(down.mock.calls).toEqual([[0xff31]]);
    expect(input.keyboard.pressed[0xff31]).toBeUndefined();
    input.unwatchAlt();
    input.unbindPointer();
  });
});
