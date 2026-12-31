/**
 * The role editor's permission catalog: plugin grouping, the disabled state,
 * and what actually gets saved.
 *
 * The behaviour that matters is that a disabled plugin's permission stays
 * ticked and stays in the payload. Dropping it would silently revoke a grant
 * just because the plugin happened to be off.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { toast } from "sonner";
import { rolePermissions } from "@/settings/server/users/role-permissions";
import { Roles } from "@/settings/server/users/Roles";
vi.mock("@/hooks/use-installed-plugins", () => ({
  useInstalledPlugins: () => [],
}));
import { setPermissionsForTesting } from "@/hooks/use-permissions";
import type { PermissionCatalogEntry } from "@/api/rbac-api";
import type { Role } from "@/api/types";

const api = vi.hoisted(() => ({
  getPermissionsCatalog: vi.fn(),
  updateRole: vi.fn(
    async (_roleId: number, _update: { permissions?: string[] }) => ({}),
  ),
  deleteRole: vi.fn(async () => ({})),
  createRole: vi.fn(async (_role: object) => ({})),
  getRoleMembers: vi.fn(async () => ({ members: [] as unknown[] })),
  getSessions: vi.fn(async () => ({ sessions: [] as unknown[] })),
  revokeSession: vi.fn(async () => ({})),
}));

vi.mock("@/api/rbac-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/rbac-api")>()),
  getPermissionsCatalog: api.getPermissionsCatalog,
  updateRole: api.updateRole,
  deleteRole: api.deleteRole,
  createRole: api.createRole,
}));
vi.mock("@/api/user-management-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/user-management-api")>()),
  getSessions: api.getSessions,
  revokeSession: api.revokeSession,
}));

vi.mock("react-i18next", async (importOriginal) => {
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

const CATALOG: PermissionCatalogEntry[] = [
  {
    group: "hosts",
    labelKey: "admin.rolePermissions.groups.hosts",
    permissions: ["hosts.view", "hosts.create"],
  },
  {
    group: "ai",
    pluginId: "ai",
    label: "AI Assistant",
    icon: "Sparkles",
    enabled: false,
    permissions: ["ai.use"],
    items: [
      {
        permission: "ai.use",
        titleKey: "permissions.use.title",
        descriptionKey: "permissions.use.description",
      },
    ],
  },
  {
    group: "automations",
    pluginId: "automations",
    label: "Automations",
    icon: "Workflow",
    enabled: true,
    permissions: ["automations.run"],
    items: [
      {
        permission: "automations.run",
        titleKey: "permissions.run.title",
        descriptionKey: "permissions.run.description",
      },
    ],
  },
];

function makeRole(permissions: string[]): Role {
  return {
    id: 7,
    name: "operators",
    displayName: "Operators",
    description: null,
    isSystem: false,
    permissions,
    createdAt: "",
    updatedAt: "",
  };
}

const roleRow = () =>
  document.querySelector('[data-slot="list-row"]') as HTMLElement;

function renderSection(role: Role) {
  return render(<Roles roles={[role]} setRoles={() => {}} reload={() => {}} />);
}

async function openEditor(role: Role) {
  const user = userEvent.setup();
  renderSection(role);

  await user.click(roleRow());
  await waitFor(() => expect(api.getPermissionsCatalog).toHaveBeenCalled());
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  setPermissionsForTesting([], true);
  api.getPermissionsCatalog.mockResolvedValue({ catalog: CATALOG });
});

describe("role permission groups", () => {
  it("labels a core group by its i18n key, not the raw wildcard", async () => {
    await openEditor(makeRole([]));

    expect(screen.getByText("admin.rolePermissions.groups.hosts")).toBeTruthy();
    expect(screen.queryByText("hosts.*")).toBeNull();
  });

  it("labels a plugin group with the plugin's display name", async () => {
    await openEditor(makeRole([]));

    expect(screen.getByText("AI Assistant")).toBeTruthy();
    expect(screen.getByText("Automations")).toBeTruthy();
  });

  it("shows a plugin permission's title beside its raw id", async () => {
    await openEditor(makeRole([]));

    expect(screen.getByText("automations:permissions.run.title")).toBeTruthy();
    expect(screen.getByTitle("automations.run")).toBeTruthy();
  });

  it("marks a disabled plugin's group", async () => {
    await openEditor(makeRole([]));

    expect(
      screen.getByText("admin.rolePermissions.pluginDisabled"),
    ).toBeTruthy();
  });

  it("does not mark an enabled plugin's group", async () => {
    await openEditor(makeRole([]));

    expect(
      screen.getAllByText("admin.rolePermissions.pluginDisabled"),
    ).toHaveLength(1);
  });

  it("lists a group once per catalog entry", async () => {
    await openEditor(makeRole([]));

    expect(screen.getAllByText("AI Assistant")).toHaveLength(1);
  });
});

describe("saving a role", () => {
  // The regression A5 fixes: the permission must survive the round trip even
  // though its plugin is disabled.
  it("keeps a disabled plugin's permission in the payload", async () => {
    const role = makeRole(["hosts.view", "ai.use"]);
    const user = await openEditor(role);

    await user.click(
      screen.getByRole("button", { name: /admin.rolePermissions.save/i }),
    );

    await waitFor(() => expect(api.updateRole).toHaveBeenCalled());
    const [, payload] = api.updateRole.mock.calls[0];
    expect(payload.permissions).toContain("ai.use");
    expect(payload.permissions).toContain("hosts.view");
  });

  it("still lets a disabled plugin's permission be revoked deliberately", async () => {
    const role = makeRole(["hosts.view", "ai.use"]);
    const user = await openEditor(role);

    await user.click(screen.getByTitle("ai.use"));
    await user.click(
      screen.getByRole("button", { name: /admin.rolePermissions.save/i }),
    );

    await waitFor(() => expect(api.updateRole).toHaveBeenCalled());
    const [, payload] = api.updateRole.mock.calls[0];
    expect(payload.permissions).not.toContain("ai.use");
    expect(payload.permissions).toContain("hosts.view");
  });
});

describe("built-in roles", () => {
  it("can have their permissions edited but not be deleted", async () => {
    renderSection({
      ...makeRole(["hosts.view"]),
      name: "user",
      isSystem: true,
    });
    expect(roleRow()).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "common.moreActions" }),
    );
    expect(
      screen.queryByRole("menuitem", { name: "common.delete" }),
    ).toBeNull();
  });

  it("leaves both buttons on a custom role", async () => {
    renderSection(makeRole(["hosts.view"]));
    expect(roleRow()).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "common.moreActions" }),
    );
    expect(
      screen.getByRole("menuitem", { name: "common.delete" }),
    ).toBeTruthy();
  });
});

describe("making and deleting a role", () => {
  it("needs both names, then creates it and loads the list again", async () => {
    const reload = vi.fn();
    render(<Roles roles={[]} setRoles={() => {}} reload={reload} />);
    const create = () =>
      userEvent.click(screen.getByRole("button", { name: "admin.createRole" }));
    await create();
    await userEvent.type(screen.getByLabelText("admin.roleName"), " ops ");
    await create();
    expect(api.createRole).not.toHaveBeenCalled();
    await userEvent.type(
      screen.getByLabelText("admin.roleDisplayName"),
      "Operators",
    );
    await create();
    expect(api.createRole).toHaveBeenCalledWith({
      name: "ops",
      displayName: "Operators",
      description: null,
    });
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(screen.queryByLabelText("admin.roleName")).toBeNull();
  });

  it("keeps the form open when the server refuses", async () => {
    api.createRole.mockRejectedValueOnce(new Error("exists"));
    const reload = vi.fn();
    render(<Roles roles={[]} setRoles={() => {}} reload={reload} />);
    await userEvent.click(
      screen.getByRole("button", { name: "admin.createRole" }),
    );
    await userEvent.type(screen.getByLabelText("admin.roleName"), "ops");
    await userEvent.type(screen.getByLabelText("admin.roleDisplayName"), "Ops");
    await userEvent.click(
      screen.getByRole("button", { name: "admin.createRole" }),
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByLabelText("admin.roleName")).toBeTruthy();
  });

  it("reads rights stored as text, and none from broken text", () => {
    const stored = (permissions: string) =>
      rolePermissions({ ...makeRole([]), permissions } as unknown as Role);
    expect(stored('["hosts.view"]')).toEqual(["hosts.view"]);
    expect(stored("{broken")).toEqual([]);
  });
});

describe("someone who runs roles but is no admin", () => {
  beforeEach(() =>
    setPermissionsForTesting(["admin.roles.manage", "hosts.view"]),
  );

  it("changes only the rights they have themselves", async () => {
    await openEditor(makeRole([]));
    const box = (name: string) =>
      screen
        .getByText(name)
        .closest("label")!
        .querySelector("button, input") as HTMLButtonElement;
    expect(box("settings.users.perm.hostsView").disabled).toBe(false);
    expect(box("settings.users.perm.hostsCreate").disabled).toBe(true);
    expect(box("admin.rolePermissions.groups.hosts").disabled).toBe(true);
  });

  it("can't delete a role that can do more than they can", async () => {
    renderSection(makeRole(["hosts.view", "hosts.create"]));
    await userEvent.click(
      screen.getByRole("button", { name: "common.moreActions" }),
    );
    expect(
      screen.queryByRole("menuitem", { name: "common.delete" }),
    ).toBeNull();
  });

  it("says the admin role has all permissions, not one", () => {
    renderSection({ ...makeRole(["*"]), name: "admin", isSystem: true });
    expect(screen.getByText("admin.rolePermissions.all")).toBeTruthy();
    expect(screen.queryByText("admin.rolePermissions.count")).toBeNull();
  });

  it("can't open the admin role, which always has every right", () => {
    renderSection({ ...makeRole([]), name: "admin", isSystem: true });
    expect(
      screen.queryByRole("button", { name: "common.moreActions" }),
    ).toBeNull();
  });
});
