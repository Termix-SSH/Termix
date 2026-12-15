import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const { save, toastError } = vi.hoisted(() => ({
  save: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
  useSettings: () => ({ values: { watchRules: [] }, save }),
}));
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { WatchEditor } from "../../../../../features/ssh-terminal/terminal-tools/watch/WatchEditor";
import { isWatchRuleOn } from "../../../../../features/ssh-terminal/terminal-tools/watch/watch-store";
import { registerSession } from "../../../../../features/ssh-terminal/session-registry";
import type { TerminalHandle } from "../../../../../features/ssh-terminal/terminal/terminal-types";

const stopSession = registerSession({ id: "tab-1", hostId: 1 }, {
  subscribeOutput: () => () => {},
} as unknown as TerminalHandle);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function addRule() {
  render(<WatchEditor tabId="tab-1" onClose={() => {}} />);
  fireEvent.change(screen.getByLabelText("terminalTools.watch.name"), {
    target: { value: "Errors" },
  });
  fireEvent.change(screen.getByLabelText("terminalTools.watch.pattern"), {
    target: { value: "error" },
  });
  fireEvent.click(screen.getByText("terminalTools.watch.add"));
}

it("says when a watch rule could not be saved and leaves it off", async () => {
  save.mockRejectedValue(new Error("database is locked"));
  addRule();
  await vi.waitFor(() =>
    expect(toastError).toHaveBeenCalledWith("terminalTools.watch.saveFailed"),
  );
  const rule = save.mock.calls[0][0].watchRules[0];
  expect(isWatchRuleOn("tab-1", rule.id)).toBe(false);
});

it("turns a saved rule on for this terminal", async () => {
  save.mockResolvedValue(undefined);
  addRule();
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  const rule = save.mock.calls[0][0].watchRules[0];
  await vi.waitFor(() => expect(isWatchRuleOn("tab-1", rule.id)).toBe(true));
  expect(toastError).not.toHaveBeenCalled();
  stopSession();
});
