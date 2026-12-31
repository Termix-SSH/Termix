import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const openSingletonTab = vi.fn();
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTabs: () => ({ openSingletonTab }),
}));

import { useOpenSettingsPage } from "@/hooks/use-open-settings-page";

describe("useOpenSettingsPage", () => {
  it("opens the asked page in Settings", () => {
    const { result } = renderHook(() => useOpenSettingsPage());
    result.current("plugin:alerts");
    expect(openSingletonTab).toHaveBeenCalledWith("settings", {
      data: { section: "plugin:alerts" },
    });
  });
});
