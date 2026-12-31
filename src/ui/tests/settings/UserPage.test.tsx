import { formatDateTime } from "@/lib/format";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { UserPage } from "@/settings/server/users/UserPage";
import { SurfaceScope } from "@/components/surface/surface-scope";
import type { Role } from "@/api/types";
import type { AdminUser } from "@/settings/server/users/shared";

const api = vi.hoisted(() => ({
  adminGetUserHosts: vi.fn(async () => [] as unknown[]),
  adminDeleteUserHost: vi.fn(async () => ({})),
  adminGetUserCredentials: vi.fn(async () => [] as unknown[]),
  adminDeleteUserCredential: vi.fn(async () => ({})),
  adminResetUserPassword: vi.fn(async () => ({ dataWiped: false })),
  adminExportUserData: vi.fn(async () => ({})),
  getSessions: vi.fn(async () => ({ sessions: [] as unknown[] })),
  revokeSession: vi.fn(async () => ({})),
  revokeAllUserSessions: vi.fn(async () => ({})),
  getApiKeys: vi.fn(async () => ({ apiKeys: [] as unknown[] })),
  createApiKey: vi.fn(async () => ({})),
  deleteApiKey: vi.fn(async () => ({})),
  deleteUser: vi.fn(async () => ({})),
  getUserList: vi.fn(async () => ({ users: [] })),
  getUserRoles: vi.fn(async () => ({ roles: [] as unknown[] })),
  assignRoleToUser: vi.fn(async () => ({})),
  removeRoleFromUser: vi.fn(async () => ({})),
  disableUser: vi.fn(async () => ({ disabled: true })),
  enableUser: vi.fn(async () => ({ disabled: false })),
  adminUpdateUserProfile: vi.fn(async () => ({})),
  getAccessReview: vi.fn(async () => ({ shares: [], total: 0 })),
  downloadAccessReviewCsv: vi.fn(async () => new Blob()),
  getUserSecondFactors: vi.fn(async () => []),
  usePermissions: vi.fn(() => ({
    permissions: ["*"],
    isAdmin: true,
    loaded: true,
    has: (_permission: string): boolean => true,
  })),
}));

vi.mock("@/api/admin-user-data-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/admin-user-data-api")>()),
  adminGetUserHosts: api.adminGetUserHosts,
  adminDeleteUserHost: api.adminDeleteUserHost,
  adminGetUserCredentials: api.adminGetUserCredentials,
  adminDeleteUserCredential: api.adminDeleteUserCredential,
}));
vi.mock("@/api/user-management-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/user-management-api")>()),
  adminResetUserPassword: api.adminResetUserPassword,
  adminExportUserData: api.adminExportUserData,
  getSessions: api.getSessions,
  revokeSession: api.revokeSession,
  revokeAllUserSessions: api.revokeAllUserSessions,
  getApiKeys: api.getApiKeys,
  createApiKey: api.createApiKey,
  deleteApiKey: api.deleteApiKey,
  deleteUser: api.deleteUser,
  getUserList: api.getUserList,
}));
vi.mock("@/api/rbac-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/rbac-api")>()),
  getUserRoles: api.getUserRoles,
  assignRoleToUser: api.assignRoleToUser,
  removeRoleFromUser: api.removeRoleFromUser,
}));
vi.mock("@/api/user-lifecycle-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  disableUser: api.disableUser,
  enableUser: api.enableUser,
  adminUpdateUserProfile: api.adminUpdateUserProfile,
  getAccessReview: api.getAccessReview,
  downloadAccessReviewCsv: api.downloadAccessReviewCsv,
}));
vi.mock("@/api/auth-methods-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserSecondFactors: api.getUserSecondFactors,
}));
vi.mock("@/hooks/use-permissions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePermissions: api.usePermissions,
}));

vi.mock("@/hosts/editor/HostEditView", () => ({
  HostEditView: () => <div data-testid="host-editor" />,
}));

vi.mock("@/credential/CredentialForm", () => ({
  CredentialForm: () => <div data-testid="credential-editor" />,
}));

vi.mock("react-i18next", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({
        t: (key: string, values?: { time?: string }) =>
          values?.time ? `${key} ${values.time}` : key,
      }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});
vi.mock("@/app-api", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({ t: (key: string) => key }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

function makeUser(overrides: Partial<AdminUser> = {}): AdminUser {
  return {
    id: "u2",
    username: "bob",
    isAdmin: false,
    isExternal: false,
    dataUnlocked: true,
    ...overrides,
  };
}

function renderPanel(
  user: AdminUser,
  callbacks: Partial<Record<string, () => void>> = {},
  roles: Role[] = [],
) {
  return render(
    <SurfaceScope>
      <UserPage
        user={user}
        roles={roles}
        onBack={callbacks.onBack ?? vi.fn()}
        onOpenHostTab={callbacks.onOpenHostTab as never}
        isAdmin={api.usePermissions().isAdmin}
        onDeleted={callbacks.onUserDeleted ?? vi.fn()}
        onChange={vi.fn()}
      />
    </SurfaceScope>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  for (const fn of Object.values(api)) fn.mockClear();
});

describe("UserPage", () => {
  it("renders all manage tabs and loads the target user's data", async () => {
    renderPanel(makeUser());

    for (const tab of [
      "admin.manageTabAccount",
      "admin.manageTabHosts",
      "admin.manageTabCredentials",
      "admin.manageTabSessions",
      "admin.manageTabDanger",
    ]) {
      expect(screen.getByRole("tab", { name: tab })).toBeTruthy();
    }

    await waitFor(() => expect(api.getUserRoles).toHaveBeenCalledWith("u2"));
    expect(
      screen
        .getByText("admin.manageTabHosts")
        .closest("[data-slot=sub-page-header]"),
    ).toBeNull();
    await userEvent.click(screen.getByText("admin.manageTabHosts"));
    await waitFor(() =>
      expect(api.adminGetUserHosts).toHaveBeenCalledWith("u2"),
    );
    await userEvent.click(screen.getByText("admin.manageTabCredentials"));
    await waitFor(() =>
      expect(api.adminGetUserCredentials).toHaveBeenCalledWith("u2"),
    );
  });

  it("skips data fetches and shows the locked notice when data is locked", async () => {
    renderPanel(makeUser({ dataUnlocked: false }));

    expect(screen.getByText("admin.dataLockedBadge")).toBeTruthy();

    await userEvent.click(screen.getByText("admin.manageTabHosts"));
    expect(screen.getByText("admin.dataLockedNotice")).toBeTruthy();
    expect(screen.queryByText("admin.addHostForUser")).toBeNull();

    expect(api.adminGetUserHosts).not.toHaveBeenCalled();
    expect(api.adminGetUserCredentials).not.toHaveBeenCalled();
  });

  it("lists the user's hosts and opens a tab via the connect button", async () => {
    api.adminGetUserHosts.mockResolvedValueOnce([
      {
        id: 7,
        name: "web-01",
        username: "root",
        ip: "10.0.0.5",
        port: 22,
        authType: "password",
        connectionType: "ssh",
      },
    ]);
    const onOpenHostTab = vi.fn();
    renderPanel(makeUser(), { onOpenHostTab });

    await userEvent.click(screen.getByText("admin.manageTabHosts"));
    await screen.findByText("web-01");

    await userEvent.click(
      screen.getByRole("button", { name: "common.moreActions" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "admin.connectToHost" }),
    );
    expect(onOpenHostTab).toHaveBeenCalledTimes(1);
    expect(onOpenHostTab.mock.calls[0][0]).toMatchObject({
      id: "7",
      ip: "10.0.0.5",
    });
  });

  it("shows a tab a plugin contributes, with the user it manages", async () => {
    const { registerSlotContribution } =
      await import("@/plugin-host/testing-host");
    const dispose = registerSlotContribution("admin.userTabs", {
      actionId: "fixture.adminTab",
      titleKey: "fixture.tabTitle",
      kind: "component",
      component: ((props: { user: AdminUser }) => (
        <div>managing {props.user.username}</div>
      )) as never,
    });
    try {
      renderPanel(makeUser());
      await userEvent.click(screen.getByText("fixture.tabTitle"));
      expect(screen.getByText("managing bob")).toBeTruthy();
    } finally {
      dispose();
    }
  });

  it("shows the locked notice instead of a plugin tab while data is locked", async () => {
    const { registerSlotContribution } =
      await import("@/plugin-host/testing-host");
    const dispose = registerSlotContribution("admin.userTabs", {
      actionId: "fixture.adminTab",
      titleKey: "fixture.tabTitle",
      kind: "component",
      component: (() => <div>plugin content</div>) as never,
    });
    try {
      renderPanel(makeUser({ dataUnlocked: false }));
      await userEvent.click(screen.getByText("fixture.tabTitle"));
      expect(screen.queryByText("plugin content")).toBeNull();
      expect(screen.getByText("admin.dataLockedNotice")).toBeTruthy();
    } finally {
      dispose();
    }
  });

  it("deletes the user from the danger tab after confirmation", async () => {
    const onUserDeleted = vi.fn();
    renderPanel(makeUser(), { onUserDeleted });

    await userEvent.click(screen.getByText("admin.manageTabDanger"));
    await userEvent.click(screen.getByText("admin.deleteUser"));
    await userEvent.click(screen.getByText("common.delete"));

    await waitFor(() => {
      expect(api.deleteUser).toHaveBeenCalledWith("bob");
      expect(onUserDeleted).toHaveBeenCalled();
    });
  });

  it("turns an account off after confirmation", async () => {
    renderPanel(makeUser({}));
    await userEvent.click(screen.getByText("admin.disableUser"));
    await userEvent.click(screen.getAllByText("admin.disableUser").at(-1)!);
    await waitFor(() => expect(api.disableUser).toHaveBeenCalledWith("u2"));
  });

  it("shows session times in the reader's own format", async () => {
    const at = "2026-12-23T05:28:12.825Z";
    api.getSessions.mockResolvedValueOnce({
      sessions: [
        { id: "s1", userId: "u2", deviceInfo: "Firefox", lastActiveAt: at },
      ],
    });
    renderPanel(makeUser());
    await userEvent.click(
      screen.getByRole("tab", { name: "admin.manageTabSessions" }),
    );
    const time = formatDateTime(at);
    expect(await screen.findByText(`admin.sessionActive ${time}`)).toBeTruthy();
  });

  it("shows only account tabs to a helpdesk role", async () => {
    api.usePermissions.mockReturnValue({
      permissions: ["admin.users.view", "admin.users.manage"],
      isAdmin: false,
      loaded: true,
      has: (permission: string) =>
        ["admin.users.view", "admin.users.manage"].includes(permission),
    });
    try {
      renderPanel(makeUser({}));
      expect(screen.queryByText("admin.manageTabHosts")).toBeNull();
      expect(screen.getByText("admin.manageTabAccess")).toBeTruthy();
      expect(screen.queryByText("admin.manageTabSessions")).toBeNull();
      expect(screen.queryByText("admin.manageApiKeys")).toBeNull();
      await userEvent.click(screen.getByText("admin.manageTabDanger"));
      expect(screen.queryByText("admin.deleteSuccessorMe")).toBeNull();
    } finally {
      api.usePermissions.mockReturnValue({
        permissions: ["*"],
        isAdmin: true,
        loaded: true,
        has: (_permission: string): boolean => true,
      });
    }
  });

  it("blocks deleting admin accounts", async () => {
    renderPanel(makeUser({ isAdmin: true }));

    await userEvent.click(screen.getByText("admin.manageTabDanger"));
    const deleteBtn = screen
      .getByText("admin.deleteUser")
      .closest("button") as HTMLButtonElement;
    expect(deleteBtn.disabled).toBe(true);
    expect(screen.getByText("admin.deleteUserAdminBlocked")).toBeTruthy();
  });

  it("asks only for this account's sessions and keys, and says when that failed", async () => {
    api.getSessions.mockRejectedValueOnce(new Error("offline"));
    api.getApiKeys.mockRejectedValueOnce(new Error("offline"));
    renderPanel(makeUser());
    expect(await screen.findByText("settings.loadFailed")).toBeTruthy();
    expect(screen.queryByText("admin.noApiKeysForUser")).toBeNull();
    expect(api.getApiKeys).toHaveBeenCalledWith("u2");
    await userEvent.click(screen.getByText("settings.tryAgain"));
    expect(await screen.findByText("admin.noApiKeysForUser")).toBeTruthy();

    await userEvent.click(screen.getByText("admin.manageTabSessions"));
    expect(api.getSessions).toHaveBeenCalledWith("u2");
    expect(await screen.findByText("settings.loadFailed")).toBeTruthy();
    expect(screen.queryByText("admin.noSessionsForUser")).toBeNull();
  });

  it("offers every account to take over the data of a deleted one", async () => {
    renderPanel(makeUser());
    await userEvent.click(screen.getByText("admin.manageTabDanger"));
    expect(api.getUserList).toHaveBeenCalledWith();
  });

  describe("for someone who helps with accounts but is no admin", () => {
    const rights = [
      "admin.users.view",
      "admin.users.manage",
      "admin.roles.manage",
      "admin.sessions.manage",
      "hosts.view",
    ];
    beforeEach(() =>
      api.usePermissions.mockReturnValue({
        permissions: rights,
        isAdmin: false,
        loaded: true,
        has: (permission: string) => rights.includes(permission),
      }),
    );
    afterEach(() =>
      api.usePermissions.mockReturnValue({
        permissions: ["*"],
        isAdmin: true,
        loaded: true,
        has: (_permission: string): boolean => true,
      }),
    );
    const role = (id: number, permissions: string[]) =>
      ({ id, name: `r${id}`, displayName: `Role ${id}`, permissions }) as Role;

    it("shows an account above them read only", async () => {
      api.getSessions.mockResolvedValueOnce({
        sessions: [
          {
            id: "s1",
            userId: "u2",
            deviceInfo: "Firefox",
            lastActiveAt: "2026-12-23T05:28:12.825Z",
          },
        ],
      });
      renderPanel(makeUser({ aboveCaller: true }), {}, [role(1, [])]);
      expect(screen.getByText("admin.accountAbove")).toBeTruthy();
      expect(screen.queryByText("admin.disableUser")).toBeNull();
      expect(screen.queryByText("admin.resetPasswordBtn")).toBeNull();
      expect(screen.queryByText("common.save")).toBeNull();
      expect(screen.queryByLabelText("admin.addRole")).toBeNull();
      expect(screen.queryByText("admin.manageTabDanger")).toBeNull();
      await userEvent.click(screen.getByText("admin.manageTabSessions"));
      expect(await screen.findByText("Firefox")).toBeTruthy();
      expect(screen.queryByText("admin.revokeAll")).toBeNull();
      expect(
        screen.queryByRole("button", { name: "common.moreActions" }),
      ).toBeNull();
    });

    it("offers only roles they could give", async () => {
      renderPanel(makeUser(), {}, [
        role(1, ["hosts.view"]),
        role(2, ["hosts.create"]),
      ]);
      screen.getByLabelText("admin.addRole").focus();
      await userEvent.keyboard("{ArrowDown}");
      expect(
        await screen.findByRole("option", { name: "Role 1" }),
      ).toBeTruthy();
      expect(screen.queryByRole("option", { name: "Role 2" })).toBeNull();
      await userEvent.click(screen.getByRole("option", { name: "Role 1" }));
      expect(api.assignRoleToUser).toHaveBeenCalledWith("u2", 1);
    });

    it("does not offer them a role for their own account", () => {
      renderPanel(makeUser({ username: "" }), {}, [role(1, [])]);
      expect(screen.queryByLabelText("admin.addRole")).toBeNull();
      expect(screen.getByText("admin.ownRoles")).toBeTruthy();
    });
  });
});
