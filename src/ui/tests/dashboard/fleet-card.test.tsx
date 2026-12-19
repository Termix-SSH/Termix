import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/ActionSlot", () => ({ ComponentSlot: () => null }));

import { FleetCard } from "@/dashboard/core-cards";

describe("FleetCard", () => {
  it("shows server facts beside the counts without hotspot lists", () => {
    render(
      <FleetCard
        hosts={[]}
        credentialCount={2}
        server={
          { version: "27.1.0", uptime: "1d", database: "healthy" } as never
        }
        onOpenSingletonTab={vi.fn()}
      />,
    );
    const line = screen.getByText("dashboard.fleet.databaseOk").parentElement!;
    const grid = line.parentElement!;
    expect(screen.queryByText("dashboard.fleet.cpuHot")).toBeNull();
    expect(line.className).toContain("@2xl:col-span-1");
    expect(grid.parentElement!.className).toContain("overflow-y-auto");
    // The card width picks the layout, since the edit panel narrows it.
    expect(grid.parentElement!.className).toContain("@container");
  });
});
