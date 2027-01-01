import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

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
vi.mock("@/api/user-management-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/user-management-api")>()),
  getUserList: vi.fn(async () => ({
    users: [
      { userId: "me", username: "admin" },
      { userId: "u2", username: "bob" },
    ],
  })),
}));
vi.mock("@/api/auth-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/auth-api")>()),
  getUserInfo: vi.fn(async () => ({ userId: "me", username: "admin" })),
}));
vi.mock("@/api/rbac-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getHostAccess: vi.fn(async () => ({ accessList: [] })),
  shareHost: vi.fn(),
  shareFolder: vi.fn(),
  updateHostAccess: vi.fn(),
  revokeHostAccess: vi.fn(),
  getFolderAccess: vi.fn(async () => ({
    rules: [
      {
        id: 1,
        targetType: "role",
        roleName: "Ops",
        permissionLevel: "connect",
      },
    ],
  })),
  getRoles: vi.fn(async () => ({
    roles: [{ id: 2, name: "operators", displayName: "Operators" }],
  })),
}));

import { SurfaceScope } from "@/components/surface/surface-scope";
import { setPermissionsForTesting } from "@/hooks/use-permissions";
import { HostShareModal } from "@/hosts/HostShareModal";
import { type Host } from "@/types/ui-types";

beforeEach(() => setPermissionsForTesting([], true));
afterEach(cleanup);

it("says that people also go through the jump hosts", async () => {
  const dialog = (jumpHosts: { hostId: string }[]) => (
    <SurfaceScope>
      <HostShareModal
        open
        onClose={() => {}}
        host={{ id: 1, name: "web", jumpHosts } as unknown as Host}
      />
    </SurfaceScope>
  );
  const { rerender } = render(dialog([]));
  await screen.findByText("bob");
  expect(screen.queryByText("hosts.sharing.throughJumpHosts")).toBeNull();
  rerender(dialog([{ hostId: "9" }]));
  expect(screen.getByText("hosts.sharing.throughJumpHosts")).toBeTruthy();
});

it("says when people need their own login, before they are refused", async () => {
  const dialog = (shareSshAuth: boolean) => (
    <SurfaceScope>
      <HostShareModal
        open
        onClose={() => {}}
        host={
          {
            id: 1,
            name: "web",
            enableSsh: true,
            shareSshAuth,
          } as unknown as Host
        }
      />
    </SurfaceScope>
  );
  const { rerender } = render(dialog(false));
  await screen.findByText("bob");
  expect(screen.getByText("hosts.sharing.ownLogin")).toBeTruthy();
  rerender(dialog(true));
  expect(screen.queryByText("hosts.sharing.ownLogin")).toBeNull();
});

it("only lets someone whose role may not share take access away", async () => {
  setPermissionsForTesting(["hosts.view"]);
  const { getHostAccess } = await import("@/api/rbac-api");
  vi.mocked(getHostAccess).mockResolvedValueOnce({
    accessList: [
      { id: 4, targetType: "user", username: "bob", permissionLevel: "view" },
    ],
  } as never);
  render(
    <SurfaceScope>
      <HostShareModal
        open
        onClose={() => {}}
        host={{ id: 1, name: "web" } as unknown as Host}
      />
    </SurfaceScope>,
  );
  expect(await screen.findByText("bob")).toBeTruthy();
  expect(screen.getByText("hosts.sharing.noRight")).toBeTruthy();
  expect(screen.queryByText("hosts.sharing.shareButton")).toBeNull();
  const level = screen.getByText("hosts.sharing.levels.view.label");
  expect(level.closest("button")?.disabled).toBe(true);
  const remove = screen.getByText("hosts.sharing.revoke");
  expect(remove.closest("button")?.disabled).toBe(false);
});

describe("HostShareModal", () => {
  it("does not offer the current user as someone to share with", async () => {
    render(
      <SurfaceScope>
        <HostShareModal
          open
          onClose={() => {}}
          host={{ id: 1, name: "web" } as unknown as Host}
        />
      </SurfaceScope>,
    );
    expect(await screen.findByText("bob")).toBeTruthy();
    expect(screen.getByText("Operators")).toBeTruthy();
    expect(screen.queryByText("admin")).toBeNull();
  });

  it("gives the permission level its own line so it is never squeezed", async () => {
    render(
      <SurfaceScope>
        <HostShareModal
          open
          onClose={() => {}}
          host={{ id: 1, name: "web" } as unknown as Host}
        />
      </SurfaceScope>,
    );
    const label = await screen.findByText("hosts.sharing.permissionLevelLabel");
    const field = label.parentElement!;
    expect(field.className).toContain("basis-full");
    expect(field.parentElement!.className).toContain("flex-wrap");
  });
});

it("shares every selected host with the same recipient", async () => {
  const close = vi.fn();
  render(
    <SurfaceScope>
      <HostShareModal
        open
        onClose={close}
        host={{ id: "12" } as Host}
        extraHosts={[{ id: "13" } as Host]}
      />
    </SurfaceScope>,
  );
  fireEvent.click(await screen.findByText("bob"));
  fireEvent.click(screen.getByText("hosts.sharing.shareWithCount"));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  const { shareHost } = await import("@/api/rbac-api");
  for (const id of [12, 13])
    expect(shareHost).toHaveBeenCalledWith(
      id,
      { targets: [{ type: "user", id: "u2" }], permissionLevel: "connect" },
      undefined,
    );
});

it("shows existing folder rules in their own section and rounded rows", async () => {
  render(
    <SurfaceScope>
      <HostShareModal open onClose={() => {}} folder="Lab" host={null} />
    </SurfaceScope>,
  );
  const title = await screen.findByText("hosts.sharing.folderRulesTitle");
  const rule = screen.getByText("Ops");
  expect(title.closest("[data-slot=section-card]")?.contains(rule)).toBe(true);
  expect(rule.closest("[data-slot=list-card]")).toBeTruthy();
});

it("says when the people to share with could not load, and tries again", async () => {
  const { getUserList } = await import("@/api/user-management-api");
  vi.mocked(getUserList).mockRejectedValueOnce(new Error("offline"));
  const host = { id: 1, name: "web" } as unknown as Host;
  const modal = (open: boolean) => (
    <SurfaceScope>
      <HostShareModal open={open} onClose={() => {}} host={host} />
    </SurfaceScope>
  );
  const { rerender } = render(modal(true));
  expect(await screen.findByText("hosts.sharing.loadError")).toBeTruthy();
  rerender(modal(false));
  rerender(modal(true));
  expect(await screen.findByText("bob")).toBeTruthy();
  expect(screen.queryByText("hosts.sharing.loadError")).toBeNull();
});
