import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const m = vi.hoisted(() => ({
  desktop: false,
  save: vi.fn(async () => ({})),
}));

vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/electron")>()),
  isElectron: () => m.desktop,
}));
vi.mock("@/api/open-tabs-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/open-tabs-api")>()),
  saveUserPreferences: m.save,
}));
vi.mock("@/api/settings-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/settings-api")>()),
  getLogLevel: async () => "info",
}));

import AboutPlace from "@/settings/server/AboutPlace";

beforeEach(() => {
  m.desktop = false;
  m.save.mockClear();
  localStorage.clear();
});

const turnOff = async () => {
  render(<AboutPlace />);
  await userEvent.click(
    screen.getByRole("switch", { name: /updateCheck|update checks/i }),
  );
  expect(localStorage.getItem("disableUpdateCheck")).toBe("true");
};

it("keeps the update check choice in this browser", async () => {
  await turnOff();
  expect(m.save).not.toHaveBeenCalled();
});

it("tells the desktop app's server, which runs its own check", async () => {
  m.desktop = true;
  await turnOff();
  expect(m.save).toHaveBeenCalledWith({ disableUpdateCheck: true });
});
