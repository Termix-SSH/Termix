import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TerminalPreview } from "@/features/ssh-terminal/look/TerminalPreview";

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({ theme: "dark" }),
}));

it("keeps its terminal colors out of the theme color check", () => {
  const { container } = render(<TerminalPreview theme="dracula" />);
  const sample = container.querySelector("[data-check-bg=skip]");
  expect(sample).not.toBeNull();
  expect(sample?.textContent).toContain("ls -la");
});
