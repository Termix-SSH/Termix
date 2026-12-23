import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const getDiskSpace = vi.hoisted(() => vi.fn());
vi.mock("@/api/disk-space-api", () => ({ getDiskSpace }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/i18n/parts/disk-space", () => ({}));

import { DiskSpaceLine } from "@/settings/server/DiskSpaceLine";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("DiskSpaceLine", () => {
  it("shows nothing while there is room", async () => {
    getDiskSpace.mockResolvedValue({
      freeBytes: 500e9,
      totalBytes: 1000e9,
      level: "ok",
    });
    const { container } = render(<DiskSpaceLine />);
    await vi.waitFor(() => expect(getDiskSpace).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("warns when the disk is nearly full", async () => {
    getDiskSpace.mockResolvedValue({
      freeBytes: 2e9,
      totalBytes: 100e9,
      level: "full",
    });
    render(<DiskSpaceLine />);
    expect(await screen.findByText("diskSpace.full")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("diskSpace.free");
  });
});
