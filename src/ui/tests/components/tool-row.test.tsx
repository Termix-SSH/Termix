import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { ToolRow } from "@/components/pane";

afterEach(cleanup);

describe("ToolRow", () => {
  it("scrolls sideways with a plain mouse wheel", () => {
    render(
      <ToolRow>
        <button type="button">Split</button>
        {createPortal(<button type="button">In a menu</button>, document.body)}
      </ToolRow>,
    );
    const row = screen.getByRole("toolbar");
    fireEvent.wheel(screen.getByText("Split"), { deltaY: 40 });
    expect(row.scrollLeft).toBe(40);
    fireEvent.wheel(screen.getByText("In a menu"), { deltaY: 40 });
    expect(row.scrollLeft).toBe(40);
  });
});
