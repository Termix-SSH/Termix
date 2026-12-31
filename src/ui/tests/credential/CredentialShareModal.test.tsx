import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Credential } from "@/types/ui-types";

const api = vi.hoisted(() => ({
  access: vi.fn(),
  share: vi.fn(),
  revoke: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/surface/surface-scope", () => ({
  InlineView: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => api.confirm,
}));
vi.mock("@/api/rbac-api", () => ({
  getCredentialAccess: api.access,
  shareCredential: api.share,
  revokeCredentialAccess: api.revoke,
  getRoles: async () => ({
    roles: [
      { id: 5, name: "deploy", displayName: "Deploy team" },
      { id: 6, name: "admins", isSystem: true },
    ],
  }),
}));
vi.mock("@/api/auth-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/auth-api")>()),
  getUserInfo: async () => ({ userId: "me" }),
}));
vi.mock("@/api/user-management-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/user-management-api")>()),
  getUserList: async () => ({
    users: [
      { userId: "me", username: "current user" },
      { userId: "alex", username: "Alex" },
    ],
  }),
}));

import { setPermissionsForTesting } from "@/hooks/use-permissions";
import { CredentialShareModal } from "@/credential/CredentialShareModal";

const credential = { id: "12", name: "Deployment key" } as Credential;

beforeEach(() => {
  setPermissionsForTesting([], true);
  api.access.mockReset().mockResolvedValue({ access: [] });
  api.share.mockReset().mockResolvedValue({ success: true });
  api.revoke.mockReset().mockResolvedValue(undefined);
  api.confirm.mockReset().mockResolvedValue(true);
});
afterEach(cleanup);

describe("CredentialShareModal", () => {
  it("shares with selected users and roles using the chosen permission and expiry", async () => {
    render(<CredentialShareModal credential={credential} onClose={() => {}} />);
    const alex = await screen.findByRole("button", { name: "Alex" });
    expect(screen.queryByText("current user")).toBeNull();
    expect(screen.queryByText("admins")).toBeNull();
    fireEvent.click(alex);
    expect(alex.getAttribute("aria-pressed")).toBe("true");
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "deploy" },
    });
    expect(screen.queryByText("Alex")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Deploy team" }));
    fireEvent.click(
      screen.getByRole("combobox", {
        name: "hosts.sharing.permissionLevelLabel",
      }),
    );
    fireEvent.click(
      screen.getByRole("option", { name: "credentials.share.levelManage" }),
    );
    fireEvent.click(
      screen.getByRole("combobox", { name: "hosts.sharing.expiryLabel" }),
    );
    fireEvent.click(
      screen.getByRole("option", { name: "hosts.sharing.expiry.custom" }),
    );
    const share = screen.getByRole("button", {
      name: "hosts.sharing.shareWithCount",
    });
    expect((share as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "2.5" },
    });
    fireEvent.click(share);
    await waitFor(() =>
      expect(api.share).toHaveBeenCalledWith(
        12,
        [
          { type: "user", id: "alex" },
          { type: "role", id: 5 },
        ],
        "manage",
        2.5,
      ),
    );
  });

  it("shows existing access in a card and revokes it after confirmation", async () => {
    api.access.mockResolvedValue({
      access: [
        {
          id: 7,
          targetType: "user",
          username: "Morgan",
          userId: "morgan",
          permissionLevel: "use",
        },
      ],
    });
    render(<CredentialShareModal credential={credential} onClose={() => {}} />);
    expect(
      (await screen.findByText("Morgan")).closest("[data-slot=list-card]"),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "hosts.sharing.revoke" }),
    );
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith(12, 7));
    expect(api.confirm).toHaveBeenCalled();
    expect(
      await screen.findByText("credentials.share.noAccessEntries"),
    ).toBeTruthy();
  });

  it("shows a load error when permissions cannot be read", async () => {
    api.access.mockRejectedValue(new Error("unavailable"));
    render(<CredentialShareModal credential={credential} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "hosts.sharing.loadError",
    );
    expect(screen.getByText("hosts.sharing.loadError")).toBeTruthy();
    expect(screen.queryByText("credentials.share.noAccessEntries")).toBeNull();
  });
});

it("only lets someone whose role may not share take access away", async () => {
  setPermissionsForTesting(["credentials.view"]);
  api.access.mockResolvedValue({
    access: [{ id: 3, targetType: "user", username: "Alex" }],
  });
  render(<CredentialShareModal credential={credential} onClose={() => {}} />);
  expect(await screen.findByText("Alex")).toBeTruthy();
  expect(screen.getByText("hosts.sharing.noRight")).toBeTruthy();
  expect(screen.queryByText("hosts.sharing.shareButton")).toBeNull();
  expect(screen.getByText("hosts.sharing.revoke")).toBeTruthy();
});
