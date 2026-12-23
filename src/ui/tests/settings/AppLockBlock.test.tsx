import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { AppLockBlock } from "@/settings/you/AppLockBlock";
import { setAppLock } from "@/lib/app-lock";

const OFF = {
  on: false,
  delay: 5,
  onSleep: true,
  biometrics: false,
  touchId: false,
};

function bridge(settings: object = OFF, platform = "linux") {
  const appLock = {
    get: vi.fn(async () => settings),
    lock: vi.fn(async () => true),
    setPin: vi.fn(async () => ({ ok: true }) as object),
    turnOff: vi.fn(async () => ({ ok: true }) as object),
    choose: vi.fn(async (choices: object) => ({ ...settings, ...choices })),
  };
  (window as { electronAPI?: unknown }).electronAPI = {
    appLock,
    getPlatform: async () => platform,
  };
  setAppLock(settings as never);
  return appLock;
}

const type = (label: string, text: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value: text } });

beforeEach(() => setAppLock(null));
afterEach(() => {
  delete (window as { electronAPI?: unknown }).electronAPI;
});

describe("the app lock settings", () => {
  it("are not there outside the desktop app", () => {
    const { container } = render(<AppLockBlock />);
    expect(container.textContent).toBe("");
  });

  it("turn on with the same PIN twice", async () => {
    const appLock = bridge();
    render(<AppLockBlock />);
    expect(screen.queryByText("appLock.lockNow")).toBeNull();
    type("appLock.pin", "123");
    fireEvent.click(screen.getByText("appLock.turnOn"));
    expect(await screen.findByText("appLock.tooShort")).toBeTruthy();
    type("appLock.pin", "4821");
    type("appLock.again", "4822");
    fireEvent.click(screen.getByText("appLock.turnOn"));
    expect(await screen.findByText("appLock.mismatch")).toBeTruthy();
    expect(appLock.setPin).not.toHaveBeenCalled();
    type("appLock.again", "4821");
    fireEvent.click(screen.getByText("appLock.turnOn"));
    await waitFor(() =>
      expect(appLock.setPin).toHaveBeenCalledWith("4821", undefined),
    );
    await waitFor(() => expect(appLock.get).toHaveBeenCalled());
  });

  it("need the PIN to turn off, and say when it is wrong", async () => {
    const appLock = bridge({ ...OFF, on: true });
    appLock.turnOff.mockResolvedValueOnce({ ok: false, reason: "wrong" });
    render(<AppLockBlock />);
    const off = screen.getByText("appLock.turnOff").closest("button")!;
    expect(off.disabled).toBe(true);
    type("appLock.current", "0000");
    fireEvent.click(off);
    expect(await screen.findByText("appLock.wrong")).toBeTruthy();
    type("appLock.current", "4821");
    fireEvent.click(off);
    await waitFor(() =>
      expect(appLock.turnOff).toHaveBeenLastCalledWith("4821"),
    );
  });

  it("lock by hand and save the choices", async () => {
    const appLock = bridge({ ...OFF, on: true, touchId: true }, "darwin");
    render(<AppLockBlock />);
    fireEvent.click(screen.getByText("appLock.lockNow"));
    expect(appLock.lock).toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("settings.device.lockOnSleep"));
    });
    expect(appLock.choose).toHaveBeenLastCalledWith({ onSleep: false });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("appLock.touchId"));
    });
    expect(appLock.choose).toHaveBeenLastCalledWith({ biometrics: true });
  });

  it("offer Windows Hello only where it is set up", async () => {
    const available = vi.fn(async () => false);
    vi.stubGlobal("PublicKeyCredential", {
      isUserVerifyingPlatformAuthenticatorAvailable: available,
    });
    bridge({ ...OFF, on: true }, "win32");
    const first = render(<AppLockBlock />);
    await waitFor(() => expect(available).toHaveBeenCalled());
    expect(screen.queryByLabelText("appLock.hello")).toBeNull();
    first.unmount();
    available.mockResolvedValue(true);
    render(<AppLockBlock />);
    expect(await screen.findByLabelText("appLock.hello")).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
