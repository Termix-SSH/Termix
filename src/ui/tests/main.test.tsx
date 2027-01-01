import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "termix-pending-view-link";

const mocks = vi.hoisted(() => ({
  rendered: null as ReactNode,
  isElectron: vi.fn(() => false),
  getStoredAuth: vi.fn(),
  getUserInfo: vi.fn(),
  fetchGuestViews: vi.fn(),
  startPluginRuntime: vi.fn(async () => {}),
  standaloneViewFor: vi.fn(),
  appViewFor: vi.fn(),
  holdAppViewLink: vi.fn(),
  logoutUser: vi.fn(),
  useHostList: vi.fn(),
  waitForEmbeddedPlugins: vi.fn(),
  getEmbeddedServerFailure: vi.fn(),
  getLook: vi.fn(),
}));

/** Look replies: before the plugins are listed, and once they are. */
const partialLook = { themeId: null };
const savedLook = { themeId: "saved-theme" };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** The look store the page loaded (openPage loads modules fresh). */
async function lookState() {
  const store = await import("@/look/theme-choice");
  return store.getLookState();
}

vi.mock("react-dom/client", () => ({
  createRoot: () => ({
    render: (node: ReactNode) => {
      mocks.rendered = node;
    },
  }),
}));
vi.mock("@/lib/client-cache-version", () => ({
  prepareClientCacheVersion: () => Promise.resolve(),
}));
vi.mock("@/i18n/i18n", () => ({}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/look/theme-provider", () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/contexts/BrandingContext", () => ({
  BrandingProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/contexts/branding", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useBranding: () => ({ appName: "Termix" }),
}));
vi.mock("@/contexts/UiPreferencesContext", () => ({
  UiPreferencesProvider: ({
    children,
    initial,
  }: {
    children: ReactNode;
    initial?: { tag?: string } | null;
  }) => (
    <>
      {initial?.tag && <span>{initial.tag}</span>}
      {children}
    </>
  ),
}));
vi.mock("@/api/ui-preferences-api", () => ({
  getUiPreferences: async () => ({ tag: "saved preferences" }),
  forgetUiPreferences: () => {},
}));
vi.mock("@/components/sonner", () => ({ Toaster: () => null }));
vi.mock("@/hooks/use-service-worker", () => ({ useServiceWorker: () => {} }));
vi.mock("@/lib/electron-wheel-zoom", () => ({
  installElectronWheelZoomGuard: () => {},
}));
vi.mock("@/lib/electron", () => ({
  isElectron: mocks.isElectron,
  localBackendPort: () => 30001,
}));
vi.mock("@/lib/embedded-server-status", () => ({
  getEmbeddedServerFailure: mocks.getEmbeddedServerFailure,
  waitForEmbeddedPlugins: mocks.waitForEmbeddedPlugins,
}));
vi.mock("@/api/look-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/look-api")>()),
  getLook: mocks.getLook,
  saveUserTheme: vi.fn(async () => {}),
}));
vi.mock("@/auth/LoginPage", () => {
  const LoginPage = ({ onLogin }: { onLogin: (username: string) => void }) => (
    <button onClick={() => onLogin("alice")}>sign in</button>
  );
  return { LoginPage, default: LoginPage };
});
vi.mock("@/lib/stored-login", () => ({
  getStoredAuth: mocks.getStoredAuth,
  clearStoredAuth: vi.fn(),
  storeAuth: vi.fn(),
  markDesktopManualLogout: vi.fn(),
  clearDesktopManualLogout: vi.fn(),
  isFirstRunMarked: () => false,
}));
vi.mock("@/api/auth-api", () => ({
  getUserInfo: mocks.getUserInfo,
  keepDesktopToken: vi.fn(async () => {}),
  logoutUser: mocks.logoutUser,
}));
vi.mock("@/plugin-host/loader", () => ({
  fetchGuestViews: mocks.fetchGuestViews,
  startPluginRuntime: mocks.startPluginRuntime,
  stopPluginRuntime: vi.fn(async () => {}),
  pluginsBooted: async () => {},
}));
vi.mock("@/registry/plugin-store", () => ({
  settledPromise: async () => {},
}));
vi.mock("@/registry/shell-bridge", () => ({
  resetShellBridge: vi.fn(),
  useShellHosts: () => ({ hosts: [], loaded: true }),
}));
vi.mock("@/plugin-host/frames/FrameState", () => ({
  FrameState: () => <div>frame state</div>,
}));
vi.mock("@/shell/controller/use-hosts", () => ({
  useHostList: mocks.useHostList,
}));
vi.mock("@/contexts/ServerStatusContext", () => ({
  ServerStatusProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/hooks/use-permissions", () => ({
  preloadPermissions: async () => {},
}));
vi.mock("@/api/open-tabs-api", () => ({
  getUserPreferences: async () => undefined,
}));
vi.mock("@/registry/tab-registry", () => ({
  standaloneViewFor: mocks.standaloneViewFor,
  appViewFor: mocks.appViewFor,
  useTabTypes: () => [],
  tabTypeForActivity: () => null,
}));
vi.mock("@/shell/controller/use-app-view-link", () => ({
  holdAppViewLink: mocks.holdAppViewLink,
}));
vi.mock("@/plugin-host/PluginViewPlaceholder", () => ({
  PluginViewPlaceholder: ({ viewId }: { viewId: string }) => (
    <div>placeholder:{viewId}</div>
  ),
}));
vi.mock("@/AppShell", () => ({
  AppShell: ({
    onLogout,
  }: {
    onLogout: (options?: { manual?: boolean }) => void;
  }) => (
    <div>
      app shell
      <button onClick={() => onLogout({ manual: true })}>sign out</button>
    </div>
  ),
}));

const originalLocation = window.location;
let replace: ReturnType<typeof vi.fn>;
let assign: ReturnType<typeof vi.fn>;

/** Loads the entry point fresh, the way a page load would. */
async function openPage(url: string) {
  window.history.replaceState({}, "", url);
  vi.resetModules();
  mocks.rendered = null;
  await import("../../main");
  await vi.waitFor(() => expect(mocks.rendered).not.toBeNull());
  render(<>{mocks.rendered}</>);
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  mocks.isElectron.mockReturnValue(false);
  mocks.getStoredAuth.mockReturnValue(null);
  mocks.getUserInfo.mockRejectedValue({ status: 401 });
  mocks.fetchGuestViews.mockResolvedValue(["example-plugin.guest"]);
  mocks.standaloneViewFor.mockImplementation((view: string) => ({
    standalone: () => <div>standalone:{view}</div>,
  }));
  mocks.appViewFor.mockReturnValue(undefined);
  replace = vi.fn();
  assign = vi.fn();
  mocks.logoutUser.mockResolvedValue({ success: true, message: "" });
  mocks.waitForEmbeddedPlugins.mockReset().mockResolvedValue("listed");
  mocks.getEmbeddedServerFailure.mockResolvedValue(null);
  mocks.getLook.mockReset().mockResolvedValue(savedLook);
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      get href() {
        return originalLocation.href;
      },
      get origin() {
        return originalLocation.origin;
      },
      get pathname() {
        return originalLocation.pathname;
      },
      get search() {
        return originalLocation.search;
      },
      get hash() {
        return originalLocation.hash;
      },
      replace,
      assign,
    },
  });
});

afterEach(() => {
  cleanup();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: originalLocation,
  });
});

describe("full-screen view links", () => {
  it("shows the login when signed out and returns to the link after it", async () => {
    await openPage("/?view=example-plugin.request&request=123");

    const signIn = await screen.findByText("sign in");
    expect(sessionStorage.getItem(KEY)).toBe(
      "/?view=example-plugin.request&request=123",
    );
    fireEvent.click(signIn);

    await vi.waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/?view=example-plugin.request&request=123",
      ),
    );
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("keeps the bare view in the desktop app", async () => {
    mocks.isElectron.mockReturnValue(true);
    mocks.standaloneViewFor.mockReturnValue(undefined);
    await openPage("/?view=example-plugin.request");

    expect(
      await screen.findByText("placeholder:example-plugin.request"),
    ).toBeTruthy();
    expect(screen.queryByText("sign in")).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("hands a signed-in view the hosts and theme its frames need", async () => {
    mocks.getUserInfo.mockResolvedValue({ username: "test" });
    await openPage("/?view=example-plugin.request");

    expect(
      await screen.findByText("standalone:example-plugin.request"),
    ).toBeTruthy();
    expect(screen.getByText("frame state")).toBeTruthy();
    expect(mocks.useHostList).toHaveBeenCalled();
  });

  it("serves a guest view without a session or a login", async () => {
    await openPage("/?view=example-plugin.guest&room=1");

    expect(
      await screen.findByText("standalone:example-plugin.guest"),
    ).toBeTruthy();
    expect(mocks.getUserInfo).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});

describe("opening the app", () => {
  it("keeps the interface font picked for this browser", async () => {
    localStorage.setItem("termix-ui-font", "inter");
    await openPage("/");
    await screen.findByText("sign in");
    expect(localStorage.getItem("termix-ui-font")).toBe("inter");
  });

  it("reads plugins only once the desktop app's server has listed them", async () => {
    let listed!: (state: string) => void;
    mocks.waitForEmbeddedPlugins.mockReturnValue(
      new Promise<string>((resolve) => (listed = resolve)),
    );
    await openPage("/");
    fireEvent.click(await screen.findByText("sign in"));
    await vi.waitFor(() =>
      expect(mocks.waitForEmbeddedPlugins).toHaveBeenCalled(),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.startPluginRuntime).not.toHaveBeenCalled();
    expect(mocks.getLook).not.toHaveBeenCalled();
    expect(screen.queryByText("app shell")).toBeNull();

    listed("listed");
    expect(await screen.findByText("app shell")).toBeTruthy();
    expect(mocks.startPluginRuntime).toHaveBeenCalledOnce();
    expect(mocks.getLook).toHaveBeenCalledOnce();
    expect((await lookState()).response).toEqual(savedLook);
  });

  it("opens the shell with the preferences read while loading", async () => {
    mocks.waitForEmbeddedPlugins.mockResolvedValue("listed");
    await openPage("/");
    fireEvent.click(await screen.findByText("sign in"));
    expect(await screen.findByText("app shell")).toBeTruthy();
    expect(screen.getByText("saved preferences")).toBeTruthy();
  });

  describe("when the plugins are listed only after the app opened", () => {
    const changed = vi.fn();
    let checks: Array<(state: string) => void>;

    beforeEach(() => {
      changed.mockClear();
      window.addEventListener("termix:plugins-changed", changed);
      checks = [];
      answered = 0;
      // The loading screen's wait gives up; each later check answers when
      // the test says so.
      mocks.waitForEmbeddedPlugins.mockImplementation(
        (_maxWaitMs: number, seenPending?: boolean) => {
          if (!seenPending) return Promise.resolve("pending");
          const check = deferred<string>();
          checks.push(check.resolve);
          return check.promise;
        },
      );
    });
    afterEach(() =>
      window.removeEventListener("termix:plugins-changed", changed),
    );

    let answered = 0;
    /** The next background check, once it has started. */
    async function nextCheck() {
      const index = answered++;
      await vi.waitFor(() => expect(checks.length).toBeGreaterThan(index));
      return checks[index];
    }

    it("keeps the saved look even when the first, partial reply comes last", async () => {
      const first = deferred<typeof partialLook>();
      const second = deferred<typeof savedLook>();
      mocks.getLook
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      await openPage("/");
      fireEvent.click(await screen.findByText("sign in"));

      (await nextCheck())("pending");
      (await nextCheck())("listed");
      await vi.waitFor(() => expect(mocks.getLook).toHaveBeenCalledTimes(2));
      second.resolve(savedLook);
      first.resolve(partialLook);

      await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
      expect(await screen.findByText("app shell")).toBeTruthy();
      expect((await lookState()).response).toEqual(savedLook);
      expect(mocks.waitForEmbeddedPlugins).toHaveBeenLastCalledWith(
        expect.any(Number),
        true,
      );
    });

    it("leaves the look cleared when the user signs out during the late read", async () => {
      mocks.getLook.mockResolvedValueOnce(partialLook);
      const late = deferred<typeof savedLook>();
      mocks.getLook.mockReturnValueOnce(late.promise);
      await openPage("/");
      fireEvent.click(await screen.findByText("sign in"));
      expect(await screen.findByText("app shell")).toBeTruthy();

      (await nextCheck())("listed");
      await vi.waitFor(() => expect(mocks.getLook).toHaveBeenCalledTimes(2));
      fireEvent.click(screen.getByText("sign out"));
      late.resolve(savedLook);

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(await lookState()).toEqual({ loaded: false, response: null });
      expect(changed).not.toHaveBeenCalled();
    });

    it("keeps the look it has when the late read fails, and reads again", async () => {
      mocks.getLook
        .mockResolvedValueOnce(partialLook)
        .mockRejectedValueOnce(new Error("busy"))
        .mockResolvedValueOnce(savedLook);
      await openPage("/");
      fireEvent.click(await screen.findByText("sign in"));
      expect(await screen.findByText("app shell")).toBeTruthy();

      (await nextCheck())("listed");
      await vi.waitFor(() => expect(mocks.getLook).toHaveBeenCalledTimes(2));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(await lookState()).toEqual({
        loaded: true,
        response: partialLook,
      });

      await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce(), {
        timeout: 6_000,
      });
      expect(mocks.getLook).toHaveBeenCalledTimes(3);
      expect((await lookState()).response).toEqual(savedLook);
    }, 10_000);

    it("keeps a theme the user saved while the late read was on its way", async () => {
      const late = deferred<typeof partialLook>();
      mocks.getLook
        .mockResolvedValueOnce(partialLook)
        .mockReturnValueOnce(late.promise)
        .mockResolvedValueOnce({ ...savedLook, themeId: "chosen" });
      await openPage("/");
      fireEvent.click(await screen.findByText("sign in"));
      expect(await screen.findByText("app shell")).toBeTruthy();

      (await nextCheck())("listed");
      await vi.waitFor(() => expect(mocks.getLook).toHaveBeenCalledTimes(2));
      const store = await import("@/look/theme-choice");
      await store.chooseThemeForAccount("chosen");
      late.resolve(partialLook);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect((await lookState()).response?.themeId).toBe("chosen");

      // The late read announces the plugin list once it applied the fresh look.
      await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce(), {
        timeout: 6_000,
      });
      expect(mocks.getLook).toHaveBeenCalledTimes(3);
      expect((await lookState()).response?.themeId).toBe("chosen");
    }, 10_000);

    it("shows the first look when the late reads started before it all fail", async () => {
      const first = deferred<typeof partialLook>();
      mocks.getLook
        .mockReturnValueOnce(first.promise)
        .mockRejectedValue(new Error("busy"));
      await openPage("/");
      fireEvent.click(await screen.findByText("sign in"));

      (await nextCheck())("listed");
      await vi.waitFor(() => expect(mocks.getLook).toHaveBeenCalledTimes(2));
      await new Promise((resolve) => setTimeout(resolve, 20));
      first.resolve(partialLook);

      expect(await screen.findByText("app shell")).toBeTruthy();
      expect(await lookState()).toEqual({
        loaded: true,
        response: partialLook,
      });
      // Ends the retries, which only fail here.
      fireEvent.click(screen.getByText("sign out"));
    });

    it("keeps a theme saved during the late read after the first look failed", async () => {
      const late = deferred<typeof partialLook>();
      mocks.getLook
        .mockRejectedValueOnce(new Error("busy"))
        .mockReturnValueOnce(late.promise)
        .mockResolvedValueOnce({ ...savedLook, themeId: "chosen" });
      await openPage("/");
      fireEvent.click(await screen.findByText("sign in"));
      expect(await screen.findByText("app shell")).toBeTruthy();
      expect(await lookState()).toEqual({ loaded: true, response: null });

      (await nextCheck())("listed");
      await vi.waitFor(() => expect(mocks.getLook).toHaveBeenCalledTimes(2));
      const store = await import("@/look/theme-choice");
      await store.chooseThemeForAccount("chosen");
      late.resolve(partialLook);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect((await lookState()).response).toBeNull();

      // The late read announces the plugin list once it applied the fresh look.
      await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce(), {
        timeout: 6_000,
      });
      expect(mocks.getLook).toHaveBeenCalledTimes(3);
      expect((await lookState()).response?.themeId).toBe("chosen");
    }, 10_000);

    it("stops checking when the user signs out", async () => {
      await openPage("/");
      fireEvent.click(await screen.findByText("sign in"));
      expect(await screen.findByText("app shell")).toBeTruthy();
      const check = await nextCheck();
      fireEvent.click(screen.getByText("sign out"));
      check("listed");

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(checks).toHaveLength(1);
      expect(mocks.getLook).toHaveBeenCalledOnce();
      expect(changed).not.toHaveBeenCalled();
    });
  });

  it("goes back to the sign-in screen when the server stops after signing in", async () => {
    mocks.isElectron.mockReturnValue(true);
    mocks.waitForEmbeddedPlugins.mockResolvedValue("failed");
    await openPage("/");
    fireEvent.click(await screen.findByText("sign in"));
    expect(await screen.findByText("sign in")).toBeTruthy();
    expect(screen.queryByText("app shell")).toBeNull();
    expect(mocks.startPluginRuntime).not.toHaveBeenCalled();
  });

  it("goes to the sign-in screen when the server stops after a stored session is checked", async () => {
    mocks.isElectron.mockReturnValue(true);
    mocks.getStoredAuth.mockReturnValue({ loggedIn: true, username: "alice" });
    mocks.getUserInfo.mockResolvedValue({ username: "alice" });
    mocks.waitForEmbeddedPlugins.mockResolvedValue("failed");
    mocks.getEmbeddedServerFailure.mockResolvedValue({
      reason: "crashed",
      port: null,
      lines: [],
    });
    await openPage("/");
    await vi.waitFor(() =>
      expect(mocks.waitForEmbeddedPlugins).toHaveBeenCalled(),
    );
    expect(await screen.findByText("sign in")).toBeTruthy();
    expect(screen.queryByText("app shell")).toBeNull();
    expect(mocks.startPluginRuntime).not.toHaveBeenCalled();
  });
});

describe("view links a tab opens in the app", () => {
  beforeEach(() => {
    mocks.getUserInfo.mockResolvedValue({ username: "test" });
    mocks.appViewFor.mockImplementation((view: string) =>
      view === "example-plugin.item" ? { id: "example-plugin.tab" } : undefined,
    );
  });

  it("opens the app and hands the tab the link", async () => {
    mocks.getStoredAuth.mockReturnValue({ loggedIn: true, username: "test" });
    await openPage("/?view=example-plugin.item&id=12");

    expect(await screen.findByText("app shell")).toBeTruthy();
    expect(screen.queryByText("standalone:example-plugin.item")).toBeNull();
    expect(mocks.holdAppViewLink).toHaveBeenCalledWith(
      "example-plugin.tab",
      "example-plugin.item",
      { id: "12" },
    );
    expect(originalLocation.search).toBe("");
  });

  it("keeps other views full screen", async () => {
    await openPage("/?view=example-plugin.request");

    expect(
      await screen.findByText("standalone:example-plugin.request"),
    ).toBeTruthy();
    expect(mocks.holdAppViewLink).not.toHaveBeenCalled();
  });

  it("keeps the full-screen view in the desktop app", async () => {
    mocks.isElectron.mockReturnValue(true);
    await openPage("/?view=example-plugin.item&id=12");

    expect(
      await screen.findByText("standalone:example-plugin.item"),
    ).toBeTruthy();
    expect(mocks.holdAppViewLink).not.toHaveBeenCalled();
  });
});

describe("signing out", () => {
  async function signedIn() {
    await openPage("/");
    fireEvent.click(await screen.findByText("sign in"));
    fireEvent.click(await screen.findByText("sign out"));
  }

  it("ends the session on the server and follows the method's sign out page", async () => {
    mocks.logoutUser.mockResolvedValue({
      success: true,
      message: "",
      redirectUrl: "https://idp.example/logout",
    });
    await signedIn();
    expect(mocks.logoutUser).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith("https://idp.example/logout"),
    );
  });

  it("stays in Termix with no sign out page", async () => {
    await signedIn();
    await vi.waitFor(() => expect(mocks.logoutUser).toHaveBeenCalled());
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("the app's code", () => {
  const loaded = vi.fn();
  beforeEach(() => {
    vi.doMock("@/boot/SignedInApp", () => {
      loaded();
      return { default: () => null };
    });
  });
  afterEach(() => vi.doUnmock("@/boot/SignedInApp"));

  it("is fetched while the sign-in form is up", async () => {
    await openPage("/");
    await screen.findByText("sign in");
    await vi.waitFor(() => expect(loaded).toHaveBeenCalled());
    expect(screen.getByText("sign in")).toBeTruthy();
  });

  it("is left out when signing in for the phone app", async () => {
    await openPage("/?return_to=termix-mobile://login");
    await screen.findByText("sign in");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(loaded).not.toHaveBeenCalled();
  });
});
