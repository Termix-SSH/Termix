import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/ActionSlot", () => ({ ComponentSlot: () => null }));

import { FleetCard, FleetCount } from "@/dashboard/core-cards";

describe("FleetCard", () => {
  it("shows every count and the server facts in one responsive row", () => {
    render(
      <FleetCard
        hosts={[]}
        credentialCount={2}
        server={
          {
            version: "27.1.0",
            uptime: "1d",
            database: "healthy",
            activeTerminals: 3,
          } as never
        }
        onOpenSingletonTab={vi.fn()}
      />,
    );
    expect(screen.queryByText("dashboard.fleet.cpuHot")).toBeNull();
    expect(screen.getByText("dashboard.fleet.terminals")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    const facts = screen
      .getByText("dashboard.fleet.uptime")
      .closest("[data-slot=stat-strip]")!;
    expect(facts.textContent).toContain("1d");
    expect(facts.textContent).toContain("dashboard.fleet.ok");
  });
});

describe("FleetCount", () => {
  it("opens the destination from the entire count and caption", () => {
    const onClick = vi.fn();
    render(<FleetCount label="Online" value={12} onClick={onClick} />);
    fireEvent.click(screen.getByText("Online"));
    fireEvent.click(screen.getByText("12"));
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("shows a count without a destination as a reading", () => {
    render(<FleetCount label="Terminals" value={3} />);
    expect(screen.getByText("Terminals")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
