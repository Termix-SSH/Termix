import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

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

const bulkUpdate = vi.hoisted(() => vi.fn());
const reset = vi.hoisted(() => vi.fn());
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/api/ssh-host-management-api", () => ({
  bulkUpdateSSHHosts: bulkUpdate,
}));
vi.mock("@/api/host-defaults-api", () => ({ resetHostToDefaults: reset }));
vi.mock("sonner", () => ({ toast: toasts }));
vi.mock("@/components/dropdown-menu", () => {
  const Pass = ({ children }: { children: React.ReactNode }) => <>{children}</>;
  return {
    DropdownMenu: Pass,
    DropdownMenuContent: Pass,
    DropdownMenuTrigger: Pass,
    DropdownMenuItem: ({
      children,
      onClick,
    }: {
      children: React.ReactNode;
      onClick: () => void;
    }) => <button onClick={onClick}>{children}</button>,
  };
});

import { SelectionBar } from "@/sidebar/tree/SelectionBar";
import type { Host } from "@/types/ui-types";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const host = (id: string, extra: Partial<Host> = {}) =>
  ({ id, name: `host${id}`, ...extra }) as Host;
const own = host("1");
const viewOnly = host("2", { isShared: true, permissionLevel: "view" });

const plugin = {
  id: "docker",
  name: "Docker",
  contributes: { settings: { host: { enableKey: "enabled" } } },
};
const sharedEdit = host("4", { isShared: true, permissionLevel: "edit" });

function bar(allHosts: Host[]) {
  return (
    <SelectionBar
      selectedHostIds={new Set(allHosts.map((h) => h.id))}
      setSelectedHostIds={() => {}}
      allHosts={allHosts}
      allFolderPaths={[]}
      hostSettingPlugins={[plugin as never]}
      onMoveHostsToFolder={() => {}}
      onOpenTab={() => {}}
      onToggleSelectionMode={() => {}}
      onDelete={async () => true}
      onBulkEdit={() => {}}
    />
  );
}

describe("SelectionBar", () => {
  it("leaves view only hosts out of a bulk change", async () => {
    reset.mockResolvedValue({ failed: 0 });
    render(bar([own, viewOnly]));
    fireEvent.click(
      screen.getByRole("button", { name: "hostDefaults.resetAll" }),
    );
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    expect(reset).toHaveBeenCalledWith([1], { all: true });
  });

  it("says so when the server refused some of the hosts", async () => {
    reset.mockResolvedValue({ failed: 1 });
    render(bar([own, host("3")]));
    fireEvent.click(
      screen.getByRole("button", { name: "hostDefaults.resetAll" }),
    );
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith("hosts.bulkUpdateFailed"),
    );
    expect(toasts.success).not.toHaveBeenCalled();
  });

  it("offers delete only when every picked host can be deleted", () => {
    const { rerender } = render(bar([own, viewOnly]));
    expect(screen.queryByText("hosts.deleteSelected")).toBeNull();
    rerender(bar([own]));
    expect(screen.getByText("hosts.deleteSelected")).toBeTruthy();
  });

  it("leaves moving and feature switches to the owner", async () => {
    bulkUpdate.mockResolvedValue({ failed: 0 });
    const disabled = (name: string) =>
      (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;
    const { rerender } = render(bar([sharedEdit]));
    expect(disabled("hosts.moveMenu")).toBe(true);
    expect(disabled("hosts.featuresMenu")).toBe(true);
    expect(disabled("bulkEdit.menu")).toBe(false);

    rerender(bar([viewOnly]));
    expect(disabled("bulkEdit.menu")).toBe(true);

    rerender(bar([own, sharedEdit]));
    expect(disabled("hosts.moveMenu")).toBe(false);
    fireEvent.click(
      screen.getByRole("button", { name: "hosts.enablePluginFeature" }),
    );
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    expect(bulkUpdate).toHaveBeenCalledWith([1], {
      pluginEnable: { docker: true },
    });
  });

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
