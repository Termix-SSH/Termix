import { render, screen, fireEvent } from "@testing-library/react";
import { it, vi, expect } from "vitest";
import { PagePins } from "@/settings/you/PagePins";
const state = vi.hoisted(() => ({
  pages: [{ id: "fixture", label: "Fixture title" }],
  pinned: [] as string[],
  locked: false,
  toggle: vi.fn(),
}));
vi.mock("@/shell/frame/pages", () => ({
  usePages: () => state.pages,
  usePagePins: () => state,
}));
vi.mock("@/shell/layout/use-layout", () => ({
  togglePinnedPage: state.toggle,
  setPinnedPages: vi.fn(),
}));
it("toggles a plugin page and drops it when the plugin goes away", () => {
  const { rerender } = render(<PagePins />);
  fireEvent.click(screen.getByRole("switch", { name: "Fixture title" }));
  expect(state.toggle).toHaveBeenCalledWith("fixture", []);
  state.pages = [];
  rerender(<PagePins />);
  expect(screen.queryByRole("switch")).toBeNull();
});
