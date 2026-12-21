import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  RailBadge,
  RailStatus,
} from "@/features/classic-layout/sidebar/RailBadge";

afterEach(cleanup);

describe("RailBadge", () => {
  it("shows nothing for zero", () => {
    const { container } = render(<RailBadge useBadge={() => 0} />);
    expect(container.textContent).toBe("");
  });

  it("shows no dot without a status", () => {
    const { container } = render(<RailStatus useStatus={() => null} />);
    expect(container.innerHTML).toBe("");
  });

  it("caps a large count", () => {
    render(<RailBadge useBadge={() => 150} />);
    expect(screen.getByText("99+")).toBeTruthy();
  });
});
