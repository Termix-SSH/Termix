import { describe, expect, it, vi, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/electron", () => ({
  isElectron: () => true,
}));
vi.mock("@/components/section-card", () => ({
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

import { DesktopAppSettings } from "@/features/classic-layout/sidebar/DesktopAppSettings";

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
    render(<DesktopAppSettings />);
    const gpu = await screen.findByLabelText(
      "newUi.sidebar.userProfile.hardwareAcceleration",
    );
    expect((gpu as HTMLInputElement).checked).toBe(true);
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
    render(<DesktopAppSettings />);
    await screen.findByLabelText("newUi.sidebar.userProfile.closeToTray");
    expect(
      screen.queryByLabelText("newUi.sidebar.userProfile.keepWebLogins"),
    ).toBeNull();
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
    render(<DesktopAppSettings />);
    const keep = (await screen.findByLabelText(
      "newUi.sidebar.userProfile.keepWebLogins",
    )) as HTMLInputElement;
    fireEvent.click(keep);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("save-desktop-settings", {
        keepWebLogins: true,
      }),
    );
    await waitFor(() => expect(keep.checked).toBe(false));
  });

  it("turns the web login switch off without protected storage (#1972)", async () => {
    const invoke = vi.fn(async () => ({
      closeToTray: true,
      hardwareAcceleration: true,
      keepWebLogins: false,
      keepWebLoginsAvailable: false,
    }));
    (window as { electronAPI?: unknown }).electronAPI = { invoke };
    render(<DesktopAppSettings />);
    const keep = (await screen.findByLabelText(
      "newUi.sidebar.userProfile.keepWebLogins",
    )) as HTMLInputElement;
    expect(keep.disabled).toBe(true);
  });
});
