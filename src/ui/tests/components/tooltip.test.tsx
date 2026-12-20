import { cleanup, render, screen, act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(keyboard: boolean) {
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (
    this: Element,
    selector: string,
  ) {
    return selector === ":focus-visible"
      ? keyboard
      : matches.call(this, selector);
  });
  render(
    <Tooltip>
      <TooltipTrigger>Pages</TooltipTrigger>
      <TooltipContent>Every page</TooltipContent>
    </Tooltip>,
  );
  act(() => screen.getByRole("button", { name: "Pages" }).focus());
}

describe("TooltipTrigger", () => {
  it("opens when the keyboard brings focus", () => {
    setup(true);
    expect(screen.getAllByText("Every page").length).toBeGreaterThan(0);
  });

  it("stays closed when focus comes back after a click", () => {
    setup(false);
    expect(screen.queryByText("Every page")).toBeNull();
  });
});
