import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import AccountPlace from "@/settings/you/AccountPlace";

const { getUserInfo, getMyApiKeys, getApiKeys } = vi.hoisted(() => ({
  getUserInfo: vi.fn(),
  getMyApiKeys: vi.fn(),
  getApiKeys: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/main-axios", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserInfo,
}));
vi.mock("@/api/user-management-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getMyApiKeys,
  getSessions: async () => ({
    sessions: [
      { id: "mine", userId: "u1", username: "alice-session" },
      { id: "other", userId: "u2", username: "other-session" },
    ],
  }),
  getApiKeys,
}));
vi.mock("@/hooks/use-installed-plugins", () => ({
  useInstalledPlugins: () => [],
}));
vi.mock("@/settings/PlaceFields", () => ({ PlaceFields: () => null }));
vi.mock("@/settings/you/YourData", () => ({ YourData: () => null }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each([false, true])(
  "lists only personal API keys for isAdmin=%s",
  async (isAdmin) => {
    getUserInfo.mockResolvedValue({
      userId: "u1",
      username: "alice",
      is_admin: isAdmin,
    });
    getMyApiKeys.mockResolvedValue({
      apiKeys: [{ id: "k1", name: "My deploy key", tokenPrefix: "fixture" }],
    });
    render(<AccountPlace />);

    expect(await screen.findByText("My deploy key")).toBeTruthy();
    expect(await screen.findByText("alice-session")).toBeTruthy();
    expect(screen.queryByText("other-session")).toBeNull();
    expect(getMyApiKeys).toHaveBeenCalledOnce();
    expect(getApiKeys).not.toHaveBeenCalled();
    expect(Boolean(screen.queryByText("settings.account.newKey"))).toBe(
      isAdmin,
    );
    expect(
      screen
        .getByRole("link", { name: "common.docs" })
        .closest("[data-setting]")
        ?.getAttribute("data-setting"),
    ).toBe("account.apiKeys");
  },
);
