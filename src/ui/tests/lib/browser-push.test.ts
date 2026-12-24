import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
vi.mock("@/lib/plugin-transport", () => ({ createPluginApi: () => api }));

import {
  browserAlerts,
  browserName,
  disableBrowserAlerts,
  dropSubscription,
  enableBrowserAlerts,
  pushProblem,
  refreshBrowserAlerts,
} from "@/lib/browser-push";
import { getDeviceId } from "@/lib/device-id";

const KEY = "BAQD";

function fakeBrowser({ permission = "granted", subscribed = false } = {}) {
  let held: ReturnType<typeof subscription> | null = null;
  const subscription = (key: Uint8Array) => ({
    options: { applicationServerKey: key.slice().buffer },
    toJSON: () => ({
      endpoint: "https://push.example.com/1",
      keys: { p256dh: "p", auth: "a" },
    }),
    unsubscribe: vi.fn(async () => {
      held = null;
      return true;
    }),
  });
  if (subscribed) held = subscription(new Uint8Array([4, 4, 3]));
  const pushManager = {
    getSubscription: vi.fn(async () => held),
    subscribe: vi.fn(async (options: { applicationServerKey: Uint8Array }) => {
      held = subscription(options.applicationServerKey);
      return held;
    }),
  };
  const worker = { pushManager };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: vi.fn(async () => worker),
      ready: Promise.resolve(worker),
    },
  });
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", {
    permission,
    requestPermission: vi.fn(async () => permission),
  });
  return { pushManager, current: () => held };
}

const onServer = (entries: unknown[]) =>
  api.get.mockImplementation(async (path: string) => ({
    data: path === "/browsers/key" ? { key: KEY } : entries,
  }));

const mine = () => ({
  installId: getDeviceId(),
  channelId: 3,
  name: "x",
  enabled: true,
  minSeverity: "warning",
  hideContent: false,
});

beforeEach(() => {
  vi.stubGlobal("isSecureContext", true);
  onServer([]);
  api.put.mockImplementation(async () => ({ data: mine() }));
  api.delete.mockResolvedValue({});
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

describe("alerts in this browser", () => {
  it("asks, subscribes with the server's key and saves it", async () => {
    const { pushManager } = fakeBrowser();
    const result = await enableBrowserAlerts({ minSeverity: "critical" });
    expect(result).toMatchObject({ channelId: 3 });
    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array([4, 4, 3]),
    });
    expect(api.put).toHaveBeenCalledWith(
      `/browsers/${getDeviceId()}`,
      expect.objectContaining({
        endpoint: "https://push.example.com/1",
        keys: { p256dh: "p", auth: "a" },
        minSeverity: "critical",
      }),
    );
  });

  it("stops when the person says no", async () => {
    fakeBrowser({ permission: "denied" });
    expect(await enableBrowserAlerts()).toBe("blocked");
    expect(api.put).not.toHaveBeenCalled();
    expect(pushProblem()).toBe("blocked");
  });

  it("says when there is no service worker to get them", async () => {
    fakeBrowser();
    vi.mocked(navigator.serviceWorker.getRegistration).mockResolvedValue(
      undefined,
    );
    expect(await enableBrowserAlerts()).toBe("unavailable");
  });

  it("reads what the server has, only when subscribed here", async () => {
    fakeBrowser();
    onServer([mine()]);
    expect(await browserAlerts()).toBeNull();
    fakeBrowser({ subscribed: true });
    onServer([mine()]);
    expect(await browserAlerts()).toMatchObject({ channelId: 3 });
  });

  it("turns off on the server and in the browser", async () => {
    const { current } = fakeBrowser({ subscribed: true });
    await disableBrowserAlerts();
    expect(api.delete).toHaveBeenCalledWith(`/browsers/${getDeviceId()}`);
    expect(current()).toBeNull();
  });

  it("renews the sign in when the app opens", async () => {
    fakeBrowser({ subscribed: true });
    onServer([mine()]);
    await refreshBrowserAlerts();
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  it("subscribes again if the browser lost it", async () => {
    const { pushManager } = fakeBrowser();
    localStorage.setItem("termix.browserAlerts", "true");
    onServer([mine()]);
    await refreshBrowserAlerts();
    expect(pushManager.subscribe).toHaveBeenCalled();
  });

  it("gives up a subscription the server does not know", async () => {
    const { current } = fakeBrowser({ subscribed: true });
    await refreshBrowserAlerts();
    expect(current()).toBeNull();
    expect(api.put).not.toHaveBeenCalled();
  });

  it("leaves a browser without alerts alone", async () => {
    fakeBrowser();
    await refreshBrowserAlerts();
    expect(api.get).not.toHaveBeenCalled();
    await dropSubscription();
  });

  it("needs HTTPS, and the installed app on an iPhone", () => {
    fakeBrowser();
    vi.stubGlobal("isSecureContext", false);
    expect(pushProblem()).toBe("insecure");
    vi.stubGlobal("isSecureContext", true);
    expect(pushProblem()).toBeNull();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1",
    );
    expect(pushProblem()).toBe("iosInstall");
    vi.restoreAllMocks();
  });

  it("names the browser", () => {
    expect(browserName("Mozilla/5.0 (Android 14) Gecko Firefox/130.0")).toBe(
      "Firefox | Android",
    );
    expect(
      browserName("Mozilla/5.0 (Windows NT 10.0) Chrome/130 Edg/130"),
    ).toBe("Edge | Windows");
    expect(browserName("curl")).toBe("Browser");
  });
});
