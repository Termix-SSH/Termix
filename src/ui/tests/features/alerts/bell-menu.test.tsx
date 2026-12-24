import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
  useTabs: () => ({ openSingletonTab: vi.fn() }),
  useHosts: () => ({ hosts: [], loaded: true }),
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

it("uses one rounded list inside the menu", () => {
  render(<BellMenu store={{} as AlertsStore} onOpenPage={() => {}} />);
  const menu = screen.getByTestId("alerts-bell-menu");
  const list = screen.getByRole("group", { name: "nav.alerts" });
  expect(list.getAttribute("data-slot")).toBe("list");
  expect(list.classList.contains("rounded-card")).toBe(true);
  expect(list.className).toContain("border-b-0");
  const open = screen.getByRole("button", { name: "bell.openPage" });
  expect(
    open.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(menu.querySelector("[data-area=float]")).toBeNull();
  expect(menu.querySelector("[data-area=frame]")).toBeNull();
});

it("keeps the dashboard list flush and retains its final divider", () => {
  render(
    <BellMenu store={{} as AlertsStore} onOpenPage={() => {}} title={false} />,
  );
  const list = screen.getByRole("group", { name: "nav.alerts" });
  expect(list.getAttribute("data-bare")).toBe("true");
  expect(list.classList.contains("rounded-card")).toBe(false);
  expect(list.className).not.toContain("border-b-0");
});
