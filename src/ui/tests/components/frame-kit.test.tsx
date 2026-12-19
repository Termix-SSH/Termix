import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToolTab } from "@/components/frame-kit";

afterEach(cleanup);

describe("ToolTab compact", () => {
  it("is an icon pill named by its label", () => {
    const onClick = vi.fn();
    render(
      <div role="tablist">
        <ToolTab
          compact
          active
          icon={<svg data-testid="icon" />}
          onClick={onClick}
        >
          Terminal
        </ToolTab>
        <ToolTab compact icon={<svg />}>
          Files
        </ToolTab>
      </div>,
    );
    const terminal = screen.getByRole("tab", { name: "Terminal" });
    expect(terminal.getAttribute("aria-selected")).toBe("true");
    expect(terminal.getAttribute("data-compact")).toBe("");
    expect(terminal.className).toContain("rounded-control");
    expect(terminal.className).toContain("bg-hover");
    expect(terminal.textContent).toBe("");
    expect(screen.getByTestId("icon")).toBeTruthy();
    fireEvent.click(terminal);
    expect(onClick).toHaveBeenCalled();
    const files = screen.getByRole("tab", { name: "Files" });
    expect(files.getAttribute("aria-selected")).toBe("false");
    expect(files.className).not.toContain(" bg-hover ");
  });

  it("keeps the full pill with its label when not compact", () => {
    render(<ToolTab icon={<svg />}>Docker</ToolTab>);
    const tab = screen.getByRole("tab", { name: "Docker" });
    expect(tab.getAttribute("data-compact")).toBeNull();
    expect(tab.textContent).toContain("Docker");
  });
});
