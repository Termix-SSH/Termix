import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/ActionSlot", () => ({ ComponentSlot: () => null }));

import { QuickActions, RecentActivityList } from "@/dashboard/core-cards";

describe("QuickActions", () => {
  it("opens each destination from its action tile", () => {
    const open = vi.fn();
    render(<QuickActions isAdmin onOpenSingletonTab={open} />);
    fireEvent.click(screen.getByRole("button", { name: "dashboard.addHost" }));
    fireEvent.click(
      screen.getByRole("button", { name: "dashboard.addCredential" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "dashboard.adminSettings" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "dashboard.userProfile" }),
    );
    expect(open.mock.calls).toEqual([
      ["host-manager", "host-manager:add-host"],
      ["host-manager", "host-manager:add-credential"],
      ["admin-settings"],
      ["user-profile"],
    ]);
  });

  it("only shows available actions to a non-admin", () => {
    render(<QuickActions isAdmin={false} onOpenSingletonTab={vi.fn()} />);
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(screen.queryByText("dashboard.adminSettings")).toBeNull();
  });
});

it("says when recent activity could not be read", () => {
  render(
    <RecentActivityList activity={[]} failed hosts={[]} onOpenTab={() => {}} />,
  );
  expect(screen.getByText("dashboard.activityLoadFailed")).toBeTruthy();
});
