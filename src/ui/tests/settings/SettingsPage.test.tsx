import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsPage } from "@/settings/SettingsPage";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: () => false }),
}));
vi.mock("@/hooks/use-installed-plugins", () => ({
  useInstalledPlugins: () => [],
}));
vi.mock("@/shell/frame/pages", () => ({
  usePagePins: () => ({ pinned: [] }),
}));
vi.mock("@/settings/place-views", async () => {
  const { lazy, useState } = await import("react");
  const views: Record<string, React.ComponentType> = {
    users: function UsersView() {
      const [open, setOpen] = useState(false);
      return open ? (
        <div>managing bob</div>
      ) : (
        <button onClick={() => setOpen(true)}>manage bob</button>
      );
    },
    look: lazy(() => new Promise(() => {})),
    security: () => <div>sessions section</div>,
  };
  return { viewFor: (id: string) => views[id], warmPlace: vi.fn() };
});

afterEach(cleanup);

it("leaves user management when another settings place is selected", async () => {
  render(<SettingsPage section="admin-users" username="admin" isAdmin />);

  await userEvent.click(screen.getByRole("button", { name: "manage bob" }));
  expect(screen.getByText("managing bob")).toBeTruthy();

  await userEvent.click(
    screen.getByRole("button", { name: "settings.place.security" }),
  );
  expect(screen.getByText("sessions section")).toBeTruthy();
  expect(screen.queryByText("managing bob")).toBeNull();
});

it("puts loading feedback and the place help button in the section immediately", () => {
  render(<SettingsPage section="look" username="admin" isAdmin />);
  const card = screen
    .getByRole("heading", { name: "settings.place.look" })
    .closest("section");
  expect(card?.contains(screen.getByRole("status"))).toBe(true);
  expect(
    card?.querySelector('[data-slot="card-header"] [data-slot="docs-link"]'),
  ).toBeTruthy();
});
