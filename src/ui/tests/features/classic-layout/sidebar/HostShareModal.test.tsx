import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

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
  getRoles: vi.fn(async () => ({
    roles: [{ id: 2, name: "operators", displayName: "Operators" }],
  })),
}));

import { SurfaceScope } from "@/components/surface/surface-scope";
import { HostShareModal } from "@/features/classic-layout/sidebar/HostShareModal";
import { type Host } from "@/types/ui-types";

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
});
