import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock(
  "../../../../features/ssh-terminal/terminal-tools/SessionTools",
  () => ({
    SessionTools: () => null,
  }),
);
import { MobileTerminalKeyboard } from "../../../../features/ssh-terminal/terminal/MobileTerminalKeyboard";

it("sends a key on a tap, not when a swipe starts on it", () => {
  const typeKey = vi.fn();
  render(
    <MobileTerminalKeyboard
      terminalRef={{ current: { typeKey } } as never}
      sessionId="tab"
    />,
  );
  const esc = screen.getByTitle("mobileKeyboard.esc");
  fireEvent.pointerDown(esc);
  fireEvent.pointerCancel(esc);
  expect(typeKey).not.toHaveBeenCalled();
  // Held back so the terminal keeps the focus and the phone keyboard stays.
  expect(fireEvent.mouseDown(esc)).toBe(false);
  fireEvent.click(esc);
  expect(typeKey).toHaveBeenCalledWith("\x1b");
});
