import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const folderId = vi.hoisted(() => vi.fn());

vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/api/host-defaults-api", async (original) => ({
  ...(await original<object>()),
  getFolderDefaultsId: folderId,
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: () => false }),
}));
vi.mock("@/shell/controller/shell-context", async () => {
  const { mockShellContext } = await import("../../shell/mock-shell");
  return mockShellContext(() => ({ hosts: { list: [] } }));
});
vi.mock("@/manage/manage-requests", () => ({
  MANAGE_REQUEST_EVENT: "manage",
  takeManageRequest: () => ({
    kind: "defaults",
    level: "folder",
    folderName: "Lab",
  }),
}));
vi.mock("@/hosts/editor/use-unsaved-guard", () => ({
  useUnsavedGuard: () => ({ setDirty: () => {}, ask: async () => true }),
}));
vi.mock("@/hosts/editor/defaults-rows", () => ({
  defaultsRows: () => [
    { key: "folder:Lab", level: "folder", folderName: "Lab", label: "Lab" },
  ],
}));
vi.mock("@/hosts/editor/HostEditView", () => ({
  HostEditView: () => <div>editor</div>,
}));

import { HostDefaultsPage } from "@/hosts/editor/HostDefaultsPage";
import type { TabProps } from "@/app-api";

afterEach(cleanup);

describe("HostDefaultsPage", () => {
  it("says when a folder's defaults could not open and tries again", async () => {
    folderId.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(4);
    render(
      <HostDefaultsPage
        {...({ tab: { id: "t" }, isVisible: true } as TabProps)}
      />,
    );
    expect(await screen.findByText("hostDefaults.loadFailed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "hosts.retry" }));
    expect(await screen.findByText("editor")).toBeTruthy();
  });
});
