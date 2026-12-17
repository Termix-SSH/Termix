import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/ActionSlot", () => ({ ComponentSlot: () => null }));
vi.mock("@/lib/plugin-transport", () => ({
  createPluginApi: () => ({ get: () => new Promise(() => {}) }),
}));

import { FleetCard } from "@/dashboard/core-cards";

describe("FleetCard", () => {
  it("puts the server line under the counts so it is never cut off", () => {
    render(
      <FleetCard
        hosts={[]}
        credentialCount={2}
        server={
          { version: "27.1.0", uptime: "1d", database: "healthy" } as never
        }
        isVisible={false}
        onOpenSingletonTab={vi.fn()}
        onOpenTab={vi.fn()}
      />,
    );
    const line = screen.getByText("dashboard.fleet.databaseOk").parentElement!;
    const grid = line.parentElement!;
    expect(grid.className).toContain("md:grid-rows-[auto_1fr]");
    expect(line.className).toContain("md:col-span-3");
    expect(grid.parentElement!.className).toContain("overflow-y-auto");
  });
});
