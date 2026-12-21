import { describe, expect, it, vi, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/electron", () => ({
  localBackendPort: () => 30001,
  isElectron: () => true,
}));
vi.mock("@/components/section-card", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SettingRow: ({
    label,
    children,
  }: {
    label: string;
    children: React.ReactNode;
  }) => (
    <label>
      {label}
      {children}
    </label>
  ),
  AdvancedBlock: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  FakeSwitch: ({
    checked,
    disabled,
    onChange,
  }: {
    checked: boolean;
    disabled?: boolean;
    onChange: (next: boolean) => void;
  }) => (
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
  ),
}));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import DevicePlace from "@/settings/you/DevicePlace";

afterEach(() => {
  delete (window as { electronAPI?: unknown }).electronAPI;
});

describe("DesktopAppSettings", () => {
  it("saves the hardware acceleration switch", async () => {
    const invoke = vi.fn(async (channel: string) =>
      channel === "get-desktop-settings"
        ? { closeToTray: true, hardwareAcceleration: true }
        : { success: true },
    );
    (window as { electronAPI?: unknown }).electronAPI = { invoke };
    render(<DevicePlace />);
    const gpu = await screen.findByLabelText(
      "settings.device.hardwareAcceleration",
    );
    expect(gpu.getAttribute("aria-checked") === "true").toBe(true);
    fireEvent.click(gpu);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("save-desktop-settings", {
        hardwareAcceleration: false,
      }),
    );
  });

  it("hides the web login switch on an older desktop app (#1972)", async () => {
    const invoke = vi.fn(async () => ({
      closeToTray: true,
      hardwareAcceleration: true,
    }));
    (window as { electronAPI?: unknown }).electronAPI = { invoke };
    render(<DevicePlace />);
    await screen.findByLabelText("settings.device.closeToTray");
    expect(screen.queryByLabelText("settings.device.keepWebLogins")).toBeNull();
  });

  it("saves the web login switch and undoes a refused save (#1972)", async () => {
    const invoke = vi.fn(async (channel: string) =>
      channel === "get-desktop-settings"
        ? {
            closeToTray: true,
            hardwareAcceleration: true,
            keepWebLogins: false,
            keepWebLoginsAvailable: true,
          }
        : { success: false },
    );
    (window as { electronAPI?: unknown }).electronAPI = { invoke };
    render(<DevicePlace />);
    const keep = (await screen.findByLabelText(
      "settings.device.keepWebLogins",
    )) as HTMLInputElement;
    fireEvent.click(keep);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("save-desktop-settings", {
        keepWebLogins: true,
      }),
    );
    await waitFor(() =>
      expect(keep.getAttribute("aria-checked") === "true").toBe(false),
    );
  });

  it("turns the web login switch off without protected storage (#1972)", async () => {
    const invoke = vi.fn(async () => ({
      closeToTray: true,
      hardwareAcceleration: true,
      keepWebLogins: false,
      keepWebLoginsAvailable: false,
    }));
    (window as { electronAPI?: unknown }).electronAPI = { invoke };
    render(<DevicePlace />);
    const keep = (await screen.findByLabelText(
      "settings.device.keepWebLogins",
    )) as HTMLInputElement;
    expect(keep.disabled).toBe(true);
  });
});

vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
