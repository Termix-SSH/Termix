import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const push = vi.hoisted(() => ({
  pushProblem: vi.fn<() => string | null>(() => null),
  browserAlerts: vi.fn(),
  enableBrowserAlerts: vi.fn(),
  disableBrowserAlerts: vi.fn(async () => {}),
}));
const api = vi.hoisted(() => ({ post: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock("@/lib/browser-push", () => push);
vi.mock("@/lib/plugin-transport", () => ({ createPluginApi: () => api }));
vi.mock("sonner", () => ({ toast }));

import { SettingsContext } from "@/settings/context";
import { WebDeviceRows } from "@/settings/you/WebDeviceRows";

const show = (has = true) =>
  render(
    <SettingsContext.Provider
      value={{
        username: "a",
        isAdmin: false,
        go: () => {},
        viewer: { isAdmin: false, isDesktop: false, has: () => has },
      }}
    >
      <WebDeviceRows />
    </SettingsContext.Provider>,
  );

const ON = {
  installId: "i",
  channelId: 4,
  name: "Firefox",
  enabled: true,
  minSeverity: "warning",
  hideContent: false,
};

const switches = () => screen.getAllByRole("switch");

afterEach(() => {
  vi.clearAllMocks();
  push.pushProblem.mockReturnValue(null);
  delete (navigator as { wakeLock?: unknown }).wakeLock;
  localStorage.clear();
});

describe("This device in a browser", () => {
  it("turns the screen setting on", () => {
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {},
    });
    show(false);
    expect(switches()).toHaveLength(1);
    fireEvent.click(switches()[0]);
    expect(localStorage.getItem("termix.keepScreenOn")).toBe("true");
  });

  it("says why alerts can't be turned on", async () => {
    push.pushProblem.mockReturnValue("insecure");
    push.browserAlerts.mockResolvedValue(null);
    show();
    await screen.findByText("settings.device.browserAlertsInsecure");
    expect(switches()[1].hasAttribute("disabled")).toBe(true);
  });

  it("turns alerts on, changes them, tests and turns them off", async () => {
    push.browserAlerts.mockResolvedValue(null);
    push.enableBrowserAlerts.mockResolvedValue(ON);
    api.post.mockResolvedValue({ data: { ok: false, error: "nope" } });
    show();
    await waitFor(() =>
      expect(switches()[1].hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(switches()[1]);
    await screen.findByText("settings.device.browserAlertsTest");
    fireEvent.click(switches()[2]);
    await waitFor(() =>
      expect(push.enableBrowserAlerts).toHaveBeenLastCalledWith({
        hideContent: true,
      }),
    );
    await waitFor(() =>
      expect(switches()[1].hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(screen.getByText("settings.device.browserAlertsTest"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("nope"));
    expect(api.post).toHaveBeenCalledWith("/channels/4/test");
    await waitFor(() =>
      expect(switches()[1].hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(switches()[1]);
    await waitFor(() => expect(push.disableBrowserAlerts).toHaveBeenCalled());
  });

  it("notes a refusal", async () => {
    push.browserAlerts.mockResolvedValue(null);
    push.enableBrowserAlerts.mockImplementation(async () => {
      push.pushProblem.mockReturnValue("blocked");
      return "blocked";
    });
    show();
    await waitFor(() =>
      expect(switches()[1].hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(switches()[1]);
    await screen.findByText("settings.device.browserAlertsBlocked");
  });
});
