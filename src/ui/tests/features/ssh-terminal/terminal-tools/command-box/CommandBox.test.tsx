import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
const warning = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { warning } }));

import { CommandBox } from "../../../../../features/ssh-terminal/terminal-tools/command-box/CommandBox";
import { commandHistory } from "../../../../../features/ssh-terminal/terminal-tools/command-box/command-history";

afterEach(() => {
  cleanup();
  commandHistory.length = 0;
  vi.useRealTimers();
});

const SENT = { sent: 1, skipped: 0, secret: false };

function show(
  send = vi.fn(async (_text: string, _run: boolean) => SENT),
  onClose = vi.fn(),
) {
  const view = render(
    <CommandBox send={send} group={false} openCount={1} onClose={onClose} />,
  );
  const field = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "terminalTools.commandBox.title",
  });
  return { ...view, send, onClose, field };
}

async function write(field: HTMLTextAreaElement, value: string) {
  fireEvent.change(field, { target: { value } });
  await act(async () => {
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
  });
}

function up(field: HTMLTextAreaElement) {
  field.setSelectionRange(0, 0);
  fireEvent.keyDown(field, { key: "ArrowUp" });
}

describe("command box", () => {
  it("sends on Ctrl+Enter and brings it back with arrow up", async () => {
    const { send, field } = show();
    await write(field, "one\ntwo");
    expect(send).toHaveBeenCalledWith("one\ntwo", true);
    expect(field.value).toBe("");
    up(field);
    expect(field.value).toBe("one\ntwo");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(field.value).toBe("");
  });

  it("does not keep text written for a password prompt", async () => {
    const { field } = show(vi.fn(async () => ({ ...SENT, secret: true })));
    await write(field, "hunter2");
    expect(field.value).toBe("");
    up(field);
    expect(field.value).toBe("");
  });

  it("keeps the text when nothing got it", async () => {
    const { field } = show(
      vi.fn(async () => ({ sent: 0, skipped: 1, secret: false })),
    );
    await write(field, "ls");
    expect(field.value).toBe("ls");
    expect(warning).toHaveBeenCalled();
  });

  it("closes with Escape and with its button", () => {
    const { field, onClose } = show();
    fireEvent.keyDown(field, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "common.close" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("takes focus after the menu that opened it gives it back", () => {
    vi.useFakeTimers();
    const { field } = show();
    field.blur();
    act(() => void vi.advanceTimersByTime(60));
    expect(document.activeElement).toBe(field);
  });
});
