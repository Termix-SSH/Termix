import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { defaultHostSidebarPreferences } from "@/types/host-sidebar-preferences";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
  usePluginUiPreferences: () => ({ values: {}, set: vi.fn() }),
}));

const setOverride = vi.fn();
vi.mock("@/contexts/UiPreferencesContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useUiPreference: (area: string, key: string) =>
    area === "hostEditor" && key === "mode" ? "simple" : undefined,
  useUiPreferencesContext: () => ({ setOverride }),
}));

const hostUpdate = vi.fn();
vi.mock(
  "@/features/classic-layout/sidebar/tree/hooks/useHostSidebarPreferences",
  () => ({
    useHostSidebarPreferences: () => ({
      preferences: defaultHostSidebarPreferences(),
      update: hostUpdate,
    }),
  }),
);

import HostListPlace from "@/settings/you/HostListPlace";

afterEach(() => {
  cleanup();
  hostUpdate.mockClear();
});

function applied(update: ReturnType<typeof vi.fn>, prev: unknown) {
  const patch = update.mock.calls[0][0];
  return typeof patch === "function" ? patch(prev) : patch;
}

describe("HostListSettings", () => {
  it("saves a toggle to the host list preferences", () => {
    render(<HostListPlace />);
    const prev = defaultHostSidebarPreferences();
    fireEvent.click(screen.getByText("settings.advanced"));
    fireEvent.click(screen.getByRole("switch", { name: "hosts.stripedRows" }));
    expect(hostUpdate).toHaveBeenCalledTimes(1);
    const next = applied(hostUpdate, prev);
    expect(next.display.stripedRows).toBe(!prev.display.stripedRows);
  });
});

vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
