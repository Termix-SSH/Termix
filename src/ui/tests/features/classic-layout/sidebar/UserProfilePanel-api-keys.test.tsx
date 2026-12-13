import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  getUserInfo: vi.fn(),
  getApiKeys: vi.fn(),
}));

vi.mock("@/main-axios", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserInfo: mocks.getUserInfo,
  getApiKeys: mocks.getApiKeys,
  getUserRoles: vi.fn(async () => ({ roles: [] })),
}));
vi.mock("@/api/system-status-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getVersionInfo: vi.fn(async () => ({ localVersion: "26.12.1" })),
}));
vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isElectron: () => false,
}));
vi.mock("@/components/theme-provider", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => ({ theme: "dark", setTheme: vi.fn() }),
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { UserProfilePanel } from "@/features/classic-layout/sidebar/UserProfilePanel";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("UserProfilePanel API keys", () => {
  it("does not ask for API keys or show them to a user who is not an admin", async () => {
    mocks.getUserInfo.mockResolvedValue({
      userId: "u1",
      username: "bob",
      is_admin: false,
    });
    render(<UserProfilePanel />);
    await waitFor(() => expect(mocks.getUserInfo).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.getApiKeys).not.toHaveBeenCalled();
    expect(
      screen.queryByText("newUi.sidebar.userProfile.sectionApiKeys"),
    ).toBeNull();
  });

  it("lists API keys for an admin", async () => {
    mocks.getUserInfo.mockResolvedValue({
      userId: "u1",
      username: "alice",
      is_admin: true,
    });
    mocks.getApiKeys.mockResolvedValue({ apiKeys: [] });
    render(<UserProfilePanel />);
    await waitFor(() => expect(mocks.getApiKeys).toHaveBeenCalledOnce());
    expect(
      await screen.findByText("newUi.sidebar.userProfile.sectionApiKeys"),
    ).toBeTruthy();
  });
});
