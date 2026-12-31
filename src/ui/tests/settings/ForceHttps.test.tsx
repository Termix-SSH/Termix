import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getHttpsSettings: vi.fn(),
  updateHttpsSettings: vi.fn(),
}));
vi.mock("@/api/settings-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...api,
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { ForceHttps } from "@/settings/server/SecurityPlace";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminHttpsSetting", () => {
  it("turns the redirect on", async () => {
    api.getHttpsSettings.mockResolvedValue({
      forceHttps: false,
      tlsEnabled: true,
    });
    api.updateHttpsSettings.mockResolvedValue({
      forceHttps: true,
      tlsEnabled: true,
    });
    render(<ForceHttps />);
    expect(await screen.findByText("admin.forceHttps")).toBeTruthy();
    const toggle = await screen.findByRole("switch");
    await vi.waitFor(() =>
      expect((toggle as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(toggle);
    await vi.waitFor(() =>
      expect(api.updateHttpsSettings).toHaveBeenCalledWith(true),
    );
    expect(screen.queryByText("admin.forceHttpsNoTls")).toBeNull();
  });

  it("says nothing is redirected while HTTPS is off", async () => {
    api.getHttpsSettings.mockResolvedValue({
      forceHttps: true,
      tlsEnabled: false,
    });
    render(<ForceHttps />);
    expect(await screen.findByText("admin.forceHttpsNoTls")).toBeTruthy();
  });
});

vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
