import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HighlightRules } from "@/features/ssh-terminal/settings/HighlightRules";
import {
  MAX_HIGHLIGHT_RULES,
  type HighlightRule,
} from "@/types/ssh-terminal/terminal-settings";

const rule = (id: string, pattern: string): HighlightRule => ({
  id,
  pattern,
  regex: false,
  matchCase: false,
  color: "red",
});

function show(rules: HighlightRule[] = []) {
  const onChange = vi.fn();
  render(<HighlightRules rules={rules} onChange={onChange} colors={{}} />);
  return { onChange, input: screen.getByRole("textbox") };
}

it("adds a rule with Enter and empties the field", async () => {
  const { onChange, input } = show([rule("a", "warn")]);
  await userEvent.type(input, "failed{Enter}");
  expect(onChange).toHaveBeenCalledWith([
    rule("a", "warn"),
    expect.objectContaining({ pattern: "failed", regex: false }),
  ]);
  expect((input as HTMLInputElement).value).toBe("");
});

it("refuses a broken pattern and says so", async () => {
  const { onChange, input } = show();
  await userEvent.click(screen.getAllByRole("checkbox")[0]);
  await userEvent.type(input, "(((");
  await userEvent.click(
    screen.getByRole("button", { name: "terminalLook.highlightAdd" }),
  );
  expect(
    await screen.findByText("terminalLook.highlightBadRegex"),
  ).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
});

it("stops at the limit", async () => {
  const full = Array.from({ length: MAX_HIGHLIGHT_RULES }, (_, i) =>
    rule(`r${i}`, `p${i}`),
  );
  const { onChange, input } = show(full);
  await userEvent.type(input, "x{Enter}");
  expect(screen.getByText("terminalLook.highlightLimit")).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
});

it("removes a rule", async () => {
  const { onChange } = show([rule("a", "warn"), rule("b", "error")]);
  await userEvent.click(
    screen.getAllByRole("button", { name: "terminalLook.highlightRemove" })[0],
  );
  expect(onChange).toHaveBeenCalledWith([rule("b", "error")]);
});
