import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RowName } from "@/sidebar/tree/HostItem/HostRowParts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const row = (menuOpen: boolean) => (
  <RowName
    name="Alpha"
    tooltip="Online"
    compact={false}
    menuOpen={menuOpen}
    markOpen={false}
    dimmed={false}
    textSize="text-sm"
  />
);

describe("RowName", () => {
  it("keeps its tooltip controlled while the host menu opens and closes", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { rerender } = render(row(false));
    rerender(row(true));
    rerender(row(false));
    expect(warn).not.toHaveBeenCalled();
  });
});
