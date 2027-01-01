import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/locales/en.json";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const m = vi.hoisted(() => ({
  isElectron: false,
  isMobile: false,
  leftOpen: true,
  alerts: true,
  sync: false,
  count: 0,
  themes: [
    { id: "system", label: "System" },
    { id: "dark", label: "Dark" },
  ],
  openSingleton: vi.fn(),
  openRailView: vi.fn(),
  logout: vi.fn(),
  setOpen: vi.fn(),
  chooseTheme: vi.fn(),
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../mock-shell")).mockShellContext(() => ({
    username: "ada",
    isElectron: m.isElectron,
    isMobile: m.isMobile,
    logout: m.logout,
    tabs: {
      openSingleton: m.openSingleton,
      activeId: "t1",
      list: [{ id: "t1", host: { id: "9", name: "web-01" } }],
    },
    palette: { open: () => {} },
    callbacks: { openRailView: m.openRailView },
    regions: { left: { open: m.leftOpen, setOpen: m.setOpen } },
  })),
}));
vi.mock("@/sidebar/rail-items", () => ({
  useRailItems: () => [
    ...(m.alerts
      ? [
          {
            id: "alerts",
            labelKey: "Alerts",
            icon: () => null,
            useBadge: () => m.count,
          },
        ]
      : []),
    ...(m.sync ? [{ id: "sync", labelKey: "Sync", icon: () => null }] : []),
  ],
}));
vi.mock("@/api/user-pictures-api", () => ({
  getUserPictures: async () => ({
    userId: "u1",
    shown: true,
    pictures: { u1: "a" },
  }),
  getUserPicture: async () => new Blob(["x"]),
  setUserPictureShown: async () => {},
}));
vi.mock("@/shell/frame/PageMenu", () => ({ PageMenu: () => null }));
vi.mock("@/shell/ActionSlot", () => ({ ComponentSlot: () => null }));
vi.mock("@/look/use-theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => ({ theme: "system" }),
}));
vi.mock("@/look/use-look-theme", () => ({
  useChooseTheme: () => m.chooseTheme,
}));
vi.mock("@/settings/appearance/appearance-controls", () => ({
  useThemeGroups: () => [{ options: m.themes }],
}));

import { Footer, PhoneHeader } from "@/shell/frame/SidebarFooter";
import { whatsNewUrl } from "@/shell/frame/whats-new-url";

function openAccount() {
  fireEvent.pointerDown(
    screen.getByRole("button", { name: "frame.accountMenu" }),
    {
      button: 0,
      ctrlKey: false,
    },
  );
}

beforeEach(() => {
  m.isElectron = false;
  m.isMobile = false;
  m.leftOpen = true;
  m.alerts = true;
  m.sync = false;
  m.count = 0;
  m.themes = [
    { id: "system", label: "System" },
    { id: "dark", label: "Dark" },
  ];
  for (const fn of [m.openSingleton, m.openRailView, m.logout, m.setOpen])
    fn.mockReset();
});

describe("sidebar footer", () => {
  it("shows the signed in user's profile picture on the account button", async () => {
    URL.createObjectURL = vi.fn(() => "blob:me");
    render(<Footer />);
    const button = screen.getByRole("button", { name: "frame.accountMenu" });
    await waitFor(() =>
      expect(button.querySelector("img")?.getAttribute("src")).toBe("blob:me"),
    );
  });

  it("opens this version's release notes from What's new", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<Footer />);
    openAccount();
    fireEvent.click(await screen.findByText("frame.whatsNew"));
    expect(open).toHaveBeenCalledWith(
      whatsNewUrl(),
      "_blank",
      "noopener,noreferrer",
    );
    expect(whatsNewUrl("27.1.0")).toBe(
      "https://github.com/Termix-SSH/Termix/releases/tag/v27.1.0",
    );
    expect(whatsNewUrl("")).toBe(
      "https://github.com/Termix-SSH/Termix/releases",
    );
    open.mockRestore();
  });

  it("opens Sync from the account menu only when Sync is there", async () => {
    render(<Footer />);
    openAccount();
    await screen.findByText("frame.whatsNew");
    expect(screen.queryByText("frame.sync")).toBeNull();
    cleanup();
    m.sync = true;
    render(<Footer />);
    openAccount();
    fireEvent.click(await screen.findByText("frame.sync"));
    expect(m.openRailView).toHaveBeenCalledWith("sync");
  });

  it("opens account settings, logs out and picks a theme", async () => {
    render(<Footer />);
    openAccount();
    fireEvent.click(await screen.findByText("settings.place.account"));
    expect(m.openSingleton).toHaveBeenCalledWith(
      "settings",
      undefined,
      undefined,
      expect.objectContaining({ section: "account" }),
    );
    openAccount();
    const themes = (await screen.findByText("nav.theme")).closest(
      "[role=menuitem]",
    ) as HTMLElement;
    expect(themes.textContent).toContain("System");
    fireEvent.keyDown(themes, { key: "ArrowRight" });
    expect(themes.getAttribute("aria-expanded")).toBe("true");
    openAccount();
    fireEvent.click(await screen.findByText("common.logout"));
    expect(m.logout).toHaveBeenCalledWith({ manual: true });
  });

  it("has no logout on the desktop app and no theme list with one theme", async () => {
    m.isElectron = true;
    m.themes = [{ id: "system", label: "System" }];
    render(<Footer />);
    openAccount();
    await screen.findByText("settings.place.account");
    expect(screen.queryByText("common.logout")).toBeNull();
    expect(screen.queryByText("nav.theme")).toBeNull();
  });

  it("opens alerts, settings and hides the sidebar", () => {
    render(<Footer />);
    fireEvent.click(
      screen.getByRole("button", { name: "features.alerts.nav.alerts" }),
    );
    expect(m.openRailView).toHaveBeenCalledWith("alerts");
    fireEvent.click(screen.getByRole("button", { name: "nav.settings" }));
    expect(m.openSingleton).toHaveBeenCalledWith("settings");
    fireEvent.click(screen.getByRole("button", { name: "frame.hideSidebar" }));
    expect(m.setOpen).toHaveBeenCalledWith(false);
  });

  it("includes the visible alert count in the bell name", () => {
    m.count = 115;
    render(<Footer />);
    expect(
      screen.getByRole("button", { name: "features.alerts.nav.alerts 99+" }),
    ).toBeTruthy();
  });

  it("names the bell with a key en.json has", () => {
    const key = "features.alerts.nav.alerts";
    const value = key
      .split(".")
      .reduce<unknown>(
        (at, part) => (at as Record<string, unknown>)?.[part],
        en,
      );
    expect(value).toBe("Alerts");
  });

  it("leaves out the bell without alerts and the gear on a phone", () => {
    m.alerts = false;
    m.isMobile = true;
    render(<Footer />);
    expect(
      screen.queryByRole("button", { name: "features.alerts.nav.alerts" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "nav.settings" })).toBeNull();
  });

  it("puts Settings in the account menu on a phone only", async () => {
    m.isMobile = true;
    const { unmount } = render(<Footer />);
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "frame.accountMenu" }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "nav.settings" }),
    );
    expect(m.openSingleton).toHaveBeenCalledWith("settings");
    unmount();
    m.isMobile = false;
    render(<Footer />);
    openAccount();
    await screen.findByText("settings.place.account");
    expect(screen.queryByRole("menuitem", { name: "nav.settings" })).toBeNull();
  });
});

describe("PhoneHeader", () => {
  it("names the host in front, but not over the host list", () => {
    m.isMobile = true;
    const header = (tree: boolean) => (
      <PhoneHeader tree={tree} back={() => {}} navigate={() => {}} />
    );
    const { rerender } = render(header(false));
    expect(screen.getByText("web-01")).toBeTruthy();
    rerender(header(true));
    expect(screen.queryByText("web-01")).toBeNull();
  });
});
