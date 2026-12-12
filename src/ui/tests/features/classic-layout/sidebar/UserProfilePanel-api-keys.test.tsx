import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  getUserInfo: vi.fn(),
  getApiKeys: vi.fn(),
}));

vi.mock("@/plugin-host/sdk-ui", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getUserInfo: mocks.getUserInfo,
  getApiKeys: mocks.getApiKeys,
  getUserRoles: vi.fn(async () => ({ roles: [] })),
  getVersionInfo: vi.fn(async () => ({ localVersion: "26.12.1" })),
  isElectron: () => false,
  useTheme: () => ({ theme: "dark", setTheme: vi.fn() }),
}));
vi.mock("@termix-ssh/plugin-sdk/frontend", async (importOriginal) => ({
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
