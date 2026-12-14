import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

const { pending, never } = vi.hoisted(() => ({
  pending: { current: null as unknown },
  never: () => new Promise<never>(() => {}),
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/panel-layout", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  PanelShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/surface/surface-scope", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => async () => true,
}));
vi.mock("@/contexts/UiPreferencesContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useUiPreference: () => "full",
}));
vi.mock("@/hooks/use-permissions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePermissions: () => ({ has: () => true }),
}));
vi.mock("@/lib/ServerStatusContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useServerStatus: () => ({ statuses: {} }),
}));
vi.mock("@/shell/tab-close-guards", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  registerTabCloseGuard: () => () => {},
}));
vi.mock("@/main-axios", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSSHHosts: vi.fn(never),
}));
vi.mock("@/api/credentials-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCredentials: vi.fn(never),
}));
vi.mock("@/manage/manage-requests", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  takePendingManageRequest: () => {
    const request = pending.current;
    pending.current = null;
    return request;
  },
}));
vi.mock("@/features/classic-layout/sidebar/HostEditor", () => ({
  HostEditor: () => <div>host-editor</div>,
}));
vi.mock("@/features/classic-layout/sidebar/CredentialEditorView", () => ({
  CredentialEditorView: () => <div>credential-editor</div>,
}));
vi.mock("@/features/classic-layout/sidebar/use-host-policy", () => ({
  useHostPolicy: () => ({ manualCreate: true }),
}));
vi.mock("@/hosts/HostsPage", () => ({ HostsPage: () => <div>hosts</div> }));
vi.mock("@/features/classic-layout/manage/ManageList", () => ({
  ManageList: () => <div>list</div>,
}));

import { ManageTab } from "@/features/classic-layout/manage/ManageTab";

afterEach(() => {
  cleanup();
  pending.current = null;
});

describe("ManageTab", () => {
  it("opens a new host form without waiting for the host list", async () => {
    pending.current = { kind: "host" };
    render(<ManageTab />);
    expect(await screen.findByText("host-editor")).toBeTruthy();
  });

  it("opens a new credential form without waiting for the list", async () => {
    pending.current = { kind: "credential" };
    render(<ManageTab />);
    expect(await screen.findByText("credential-editor")).toBeTruthy();
  });
});
