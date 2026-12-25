import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/app-api", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/ActionSlot", () => ({
  ActionSlot: ({
    renderItem,
  }: {
    renderItem: (item: object, invoke: () => void) => React.ReactNode;
  }) => (
    <>
      {renderItem(
        { titleKey: "own", icon: () => <svg data-testid="own-icon" /> },
        () => {},
      )}
      {renderItem({ titleKey: "plain" }, () => {})}
    </>
  ),
}));

import { SelectionBar } from "@/sidebar/tree/SelectionBar";

afterEach(cleanup);

describe("SelectionBar", () => {
  it("shows each action with its own icon", () => {
    render(
      <SelectionBar
        selectedHostIds={new Set(["1"])}
        setSelectedHostIds={() => {}}
        allHosts={[]}
        allFolderPaths={[]}
        hostSettingPlugins={[]}
        onMoveHostsToFolder={() => {}}
        onOpenTab={() => {}}
        onToggleSelectionMode={() => {}}
        onDelete={async () => true}
        onBulkEdit={() => {}}
      />,
    );
    const own = screen.getByRole("button", { name: "own" });
    expect(own.contains(screen.getByTestId("own-icon"))).toBe(true);
    const plain = screen.getByRole("button", { name: "plain" });
    expect(plain.querySelector("svg")).toBeNull();
  });
});
