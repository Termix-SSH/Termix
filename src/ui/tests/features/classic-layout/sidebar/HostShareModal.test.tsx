import { afterEach, describe, expect, it, vi } from "vitest";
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
vi.mock("@/main-axios", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getHostAccess: vi.fn(async () => ({ accessList: [] })),
  getUserList: vi.fn(async () => ({
    users: [
      { userId: "me", username: "admin" },
      { userId: "u2", username: "bob" },
    ],
  })),
  getUserInfo: vi.fn(async () => ({ userId: "me", username: "admin" })),
  shareHost: vi.fn(),
  shareFolder: vi.fn(),
  updateHostAccess: vi.fn(),
  revokeHostAccess: vi.fn(),
}));
vi.mock("@/api/rbac-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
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
import { HostShareModal } from "@/features/classic-layout/sidebar/HostShareModal";
import { type Host } from "@/types/ui-types";

afterEach(cleanup);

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
  const { shareHost } = await import("@/main-axios");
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
