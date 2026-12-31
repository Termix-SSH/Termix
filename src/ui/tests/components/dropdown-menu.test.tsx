import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";

afterEach(cleanup);

describe("DropdownMenuSubContent", () => {
  it("keeps the open menu inside the full screen pane", () => {
    const pane = document.body.appendChild(document.createElement("section"));
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: pane,
    });
    try {
      render(
        <DropdownMenu open>
          <DropdownMenuTrigger>Display</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Scale</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>,
      );
      expect(pane.contains(screen.getByText("Scale"))).toBe(true);
    } finally {
      Reflect.deleteProperty(document, "fullscreenElement");
      pane.remove();
    }
  });
  it("renders outside the parent menu so its scroll area can't clip it", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Tools</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuSub open>
            <DropdownMenuSubTrigger>Send key</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem>Ctrl+Q</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const item = screen.getByText("Ctrl+Q");
    const parent = document.querySelector(
      '[data-slot="dropdown-menu-content"]',
    );
    expect(parent).toBeTruthy();
    expect(parent!.contains(item)).toBe(false);
    // A long list scrolls instead of running off the screen.
    const sub = document.querySelector<HTMLElement>(
      '[data-slot="dropdown-menu-sub-content"]',
    )!;
    expect(sub.style.maxHeight).toContain("available-height");
  });
  it("fits a phone by wrapping its long rows", () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    try {
      render(
        <DropdownMenu open>
          <DropdownMenuTrigger>More</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuSub open>
              <DropdownMenuSubTrigger>Import</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem>Import from another app</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </DropdownMenuContent>
        </DropdownMenu>,
      );
      const sub = document.querySelector<HTMLElement>(
        '[data-slot="dropdown-menu-sub-content"]',
      )!;
      expect(sub.style.maxWidth).toContain("available-width");
    } finally {
      window.innerWidth = width;
    }
  });
});
