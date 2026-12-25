import { render } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { TerminalPreview } from "@/features/ssh-terminal/look/TerminalPreview";

const shown = vi.hoisted(() => ({ theme: "dark", mode: "dark" }));
vi.mock("@/components/use-theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => shown,
}));

beforeEach(() => {
  shown.theme = "dark";
});

it("keeps its terminal colors out of the theme color check", () => {
  const { container } = render(<TerminalPreview theme="dracula" />);
  const sample = container.querySelector("[data-check-bg=skip]");
  expect(sample).not.toBeNull();
  expect(sample?.textContent).toContain("ls -la");
});

it("draws the picked app theme's colors, not plain Dark", () => {
  shown.theme = "nord";
  const { container } = render(<TerminalPreview theme="termix" />);
  const sample = container.querySelector<HTMLElement>("[data-check-bg=skip]")!;
  expect(sample.outerHTML).toContain("rgb(46, 52, 64)");
});
