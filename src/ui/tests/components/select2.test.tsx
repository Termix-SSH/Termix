import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Select2 } from "@/components/select2";

afterEach(cleanup);

describe("Select2", () => {
  it("hides the form copy of the select from screen readers", () => {
    const { container } = render(
      <Select2 aria-label="Protocol" defaultValue="ssh">
        <option value="ssh">SSH</option>
        <option value="rdp">RDP</option>
      </Select2>,
    );
    const native = container.querySelector("select");
    expect(native?.getAttribute("aria-hidden")).toBe("true");
    expect(native?.tabIndex).toBe(-1);
    // Only the button is named for assistive tech.
    expect(screen.getAllByLabelText("Protocol")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Protocol" })).toBeTruthy();
  });

  it("shows a translated placeholder when nothing is chosen", () => {
    render(
      <Select2 aria-label="Auth">
        <option value="a">A</option>
      </Select2>,
    );
    expect(screen.getByRole("button", { name: "Auth" }).textContent).toBe(
      "common.selectOption",
    );
  });
});
