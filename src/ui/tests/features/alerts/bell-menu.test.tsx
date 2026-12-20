import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
  useTabs: () => ({ openSingletonTab: vi.fn() }),
}));
vi.mock("@/features/alerts/use-alert-items", () => ({
  useAlertItems: () => ({
    items: [],
    loading: false,
    error: null,
    setRead: vi.fn(),
  }),
}));

import { BellMenu } from "@/features/alerts/BellMenu";
import type { AlertsStore } from "@/features/alerts/store";

afterEach(cleanup);

it("draws the list and footer inside the menu, not as floats of their own", () => {
  render(<BellMenu store={{} as AlertsStore} onOpenPage={() => {}} />);
  const menu = screen.getByTestId("alerts-bell-menu");
  // The popover is the float; a float inside it would draw a second outline.
  expect(menu.querySelector("[data-area=float]")).toBeNull();
  expect(menu.querySelectorAll("[data-area=frame]")).toHaveLength(2);
});
