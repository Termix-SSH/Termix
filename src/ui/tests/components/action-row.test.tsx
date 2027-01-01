import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ActionRow } from "@/components/pane";

describe("ActionRow", () => {
  it("takes more rows instead of cutting buttons off", () => {
    render(<ActionRow end={<button>View</button>}>Add</ActionRow>);
    const row = screen.getByRole("toolbar");
    expect(row.classList.contains("flex-wrap")).toBe(true);
    expect(row.classList.contains("min-h-action-row")).toBe(true);
    expect(row.classList.contains("h-action-row")).toBe(false);
    expect(row.className).toContain(
      "max-sm:*:data-[slot=action-end]:flex-wrap",
    );
  });

  it("stays one line as a floating box", () => {
    render(<ActionRow floating>Add</ActionRow>);
    const row = screen.getByRole("toolbar");
    expect(row.classList.contains("flex-wrap")).toBe(false);
    expect(row.classList.contains("h-action-row")).toBe(true);
  });
});
