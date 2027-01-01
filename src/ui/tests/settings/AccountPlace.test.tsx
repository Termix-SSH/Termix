import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { forgetUserPictures } from "@/lib/user-pictures";
import AccountPlace from "@/settings/you/AccountPlace";
import {
  registerLoginMethod,
  registerSecondFactor,
} from "@/registry/auth-registry";

const electron = vi.hoisted(() => ({ on: false }));
const pictures = vi.hoisted(() => ({
  get: vi.fn(async () => ({
    userId: "u1",
    shown: null as boolean | null,
    pictures: {},
  })),
  set: vi.fn(async (_shown: boolean) => {}),
}));
vi.mock("@/api/user-pictures-api", () => ({
  getUserPictures: pictures.get,
  getUserPicture: async () => new Blob(),
  setUserPictureShown: pictures.set,
}));

const { getUserInfo, getMyApiKeys, getApiKeys, getUserRoles } = vi.hoisted(
  () => ({
    getUserInfo: vi.fn(),
    getMyApiKeys: vi.fn(),
    getApiKeys: vi.fn(),
    getUserRoles: vi.fn(async () => ({ roles: [] as object[] })),
  }),
);

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/api/auth-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/auth-api")>()),
  getUserInfo,
}));
vi.mock("@/api/rbac-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/rbac-api")>()),
  getUserRoles,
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
vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isElectron: () => electron.on,
}));
vi.mock("@/hooks/use-installed-plugins", () => ({
  useInstalledPlugins: () => [],
}));
vi.mock("@/settings/PlaceFields", () => ({ PlaceFields: () => null }));
vi.mock("@/settings/you/YourData", () => ({ YourData: () => null }));

afterEach(() => {
  cleanup();
  electron.on = false;
  vi.clearAllMocks();
});

it("shows the passkeys and the security key step of one feature", async () => {
  getUserInfo.mockResolvedValue({ userId: "u1", username: "alice" });
  getMyApiKeys.mockResolvedValue({ apiKeys: [] });
  const drop = [
    registerLoginMethod({
      pluginId: "webauthn",
      id: "passkey",
      titleKey: "Passkeys",
      enrollment: () => <p>passkey list</p>,
    }),
    registerSecondFactor({
      pluginId: "webauthn",
      id: "security-key",
      titleKey: "Security key",
      enrollment: () => <p>key step</p>,
    }),
  ];
  render(<AccountPlace />);
  expect(await screen.findByText("passkey list")).toBeTruthy();
  expect(screen.getByText("key step")).toBeTruthy();
  drop.forEach((remove) => remove());
});

it("sends a linked desktop to the server for its keys", async () => {
  electron.on = true;
  getUserInfo.mockResolvedValue({
    userId: "u1",
    username: "alice",
    linked: {
      serverUrl: "https://termix.test/",
      serverName: "Home",
      username: "alice",
      isAdmin: false,
      roles: [],
    },
  });
  getMyApiKeys.mockResolvedValue({ apiKeys: [] });
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  render(<AccountPlace />);
  fireEvent.click(await screen.findByText("settings.account.openInBrowser"));
  expect(open).toHaveBeenCalledWith(
    "https://termix.test/?open=account",
    "_blank",
    "noopener,noreferrer",
  );
  // The desktop's own backend has other keys and sessions than the server.
  expect(getMyApiKeys).not.toHaveBeenCalled();
  expect(screen.queryByText("settings.account.apiKeys")).toBeNull();
  expect(screen.queryByText("alice-session")).toBeNull();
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

it("shows the kind of account once, then the other roles", async () => {
  getUserInfo.mockResolvedValue({
    userId: "u1",
    username: "alice",
    is_admin: false,
  });
  getMyApiKeys.mockResolvedValue({ apiKeys: [] });
  getUserRoles.mockResolvedValue({
    roles: [
      { roleDisplayName: "rbac.roles.user" },
      { roleDisplayName: "rbac.roles.auditor" },
    ],
  });
  render(<AccountPlace />);

  expect(await screen.findByText("rbac.roles.auditor")).toBeTruthy();
  expect(screen.getByText("settings.account.roleUser")).toBeTruthy();
  expect(screen.queryByText("rbac.roles.user")).toBeNull();
  // Only admins can make a key, so it says who to ask.
  expect(screen.getByText("settings.account.noKeysAskAdmin")).toBeTruthy();
});

it("offers the picture switch only to someone with a picture", async () => {
  getUserInfo.mockResolvedValue({ userId: "u1", username: "alice" });
  getMyApiKeys.mockResolvedValue({ apiKeys: [] });
  render(<AccountPlace />);
  await screen.findByText("settings.account.profile");
  expect(screen.queryByText("settings.account.picture")).toBeNull();
  cleanup();
  forgetUserPictures();

  pictures.get.mockResolvedValue({ userId: "u1", shown: true, pictures: {} });
  render(<AccountPlace />);
  await screen.findByText("settings.account.picture");
  fireEvent.click(screen.getByRole("switch"));
  await waitFor(() => expect(pictures.set).toHaveBeenCalledWith(false));
});
