import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Checkbox } from "@/components/checkbox";
import { rowPress } from "@/features/snippets/row-press";

describe("rowPress", () => {
  it("toggles on click, Enter and Space, without nesting buttons", () => {
    const onPress = vi.fn();
    const { container } = render(
      <div {...rowPress(onPress)}>
        <Checkbox checked={false} tabIndex={-1} aria-hidden />
        <span>Host</span>
      </div>,
    );
    const row = screen.getByRole("button");
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: "Enter" });
    fireEvent.keyDown(row, { key: " " });
    fireEvent.keyDown(row, { key: "a" });
    expect(onPress).toHaveBeenCalledTimes(3);
    expect(row.tabIndex).toBe(0);
    expect(container.querySelector("button button")).toBeNull();
  });
});
