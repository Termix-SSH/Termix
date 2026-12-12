import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const transport = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/plugin-transport", () => ({
  createPluginApi: () => ({ get: transport.get }),
}));

const settings = vi.hoisted(() => ({ updatePluginAdminSettings: vi.fn() }));
vi.mock("@/api/plugins-api", () => settings);

const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { FirstRunLine } from "@/features/telemetry/FirstRunLine";

const STATUS = {
  enabled: true,
  locked: false,
  lastSentAt: null,
  lastError: null,
};

describe("FirstRunLine", () => {
  beforeEach(() => {
    transport.get.mockReset();
    settings.updatePluginAdminSettings.mockReset();
    toast.error.mockReset();
  });

  it("shows the plain line with the switch on", async () => {
    transport.get.mockResolvedValue({ data: STATUS });
    render(<FirstRunLine />);
    expect(
      await screen.findByText("features.telemetry.firstRun.text"),
    ).toBeTruthy();
    const toggle = screen.getByRole("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(transport.get).toHaveBeenCalledWith("/status");
  });

  it("turns usage statistics off", async () => {
    transport.get.mockResolvedValue({ data: STATUS });
    settings.updatePluginAdminSettings.mockResolvedValue(undefined);
    render(<FirstRunLine />);
    fireEvent.click(await screen.findByRole("switch"));
    await waitFor(() =>
      expect(settings.updatePluginAdminSettings).toHaveBeenCalledWith(
        "telemetry",
        { enabled: false },
      ),
    );
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe(
      "false",
    );
  });

  it("puts the switch back when saving fails", async () => {
    transport.get.mockResolvedValue({ data: STATUS });
    settings.updatePluginAdminSettings.mockRejectedValue(new Error("nope"));
    render(<FirstRunLine />);
    fireEvent.click(await screen.findByRole("switch"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "features.telemetry.firstRun.saveFailed",
      ),
    );
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  it("locks the switch when ENABLE_TELEMETRY is set", async () => {
    transport.get.mockResolvedValue({
      data: { ...STATUS, enabled: false, locked: true },
    });
    render(<FirstRunLine />);
    const toggle = await screen.findByRole("switch");
    expect(toggle.hasAttribute("disabled")).toBe(true);
  });

  it("shows nothing when the status can't load", async () => {
    transport.get.mockRejectedValue(new Error("403"));
    const { container } = render(<FirstRunLine />);
    await waitFor(() => expect(transport.get).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
