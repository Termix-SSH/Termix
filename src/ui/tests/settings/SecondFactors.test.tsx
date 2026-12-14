import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getUserSecondFactors: vi.fn(),
  resetUserSecondFactors: vi.fn(),
}));
vi.mock("@/api/auth-methods-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserSecondFactors: api.getUserSecondFactors,
  resetUserSecondFactors: api.resetUserSecondFactors,
}));
vi.mock("react-i18next", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({
        t: (key: string, opts?: Record<string, unknown>) =>
          opts?.plugin ? `${key}:${opts.plugin}` : key,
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
      useTranslation: () => ({
        t: (key: string, opts?: Record<string, unknown>) =>
          opts?.plugin ? `${key}:${opts.plugin}` : key,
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
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SecondFactors } from "@/settings/server/users/UserAccount";
import type { AdminUser } from "@/settings/server/users/shared";

afterEach(() => vi.clearAllMocks());

describe("AdminSecondFactorsSection", () => {
  it("shows a factor whose plugin is off and resets after confirming", async () => {
    api.getUserSecondFactors.mockResolvedValue([
      {
        pluginId: "totp",
        factorId: "totp",
        labelKey: "factor",
        available: true,
      },
      { pluginId: "yubi", factorId: "otp", labelKey: null, available: false },
    ]);
    api.resetUserSecondFactors.mockResolvedValue(undefined);
    const onReset = vi.fn();
    const requestConfirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <SecondFactors
        user={{ id: "u1", username: "alice" } as AdminUser}
        onChange={onReset}
        canManage
      />,
    );
    expect(
      await screen.findByTitle("admin.secondFactorUnavailable"),
    ).toBeTruthy();
    // A plugin's label resolves in its own namespace.
    expect(screen.getByText("totp:factor")).toBeTruthy();
    fireEvent.click(screen.getByText("admin.resetSecondFactors"));
    expect(requestConfirm).toHaveBeenCalled();
    await waitFor(() =>
      expect(api.resetUserSecondFactors).toHaveBeenCalledWith("u1"),
    );
    expect(onReset).toHaveBeenCalled();
  });
});
