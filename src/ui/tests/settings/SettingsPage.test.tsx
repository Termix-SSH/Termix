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
  const { useState } = await import("react");
  return {
    PLACE_VIEWS: {
      users: function UsersView() {
        const [open, setOpen] = useState(false);
        return open ? (
          <div>managing bob</div>
        ) : (
          <button onClick={() => setOpen(true)}>manage bob</button>
        );
      },
      security: () => <div>sessions section</div>,
    },
  };
});

afterEach(cleanup);

it("leaves user management when another settings place is selected", async () => {
  render(<SettingsPage section="admin-users" username="admin" isAdmin />);

  await userEvent.click(screen.getByRole("button", { name: "manage bob" }));
  expect(screen.getByText("managing bob")).toBeTruthy();

  await userEvent.click(
    screen.getByRole("option", { name: "settings.place.security" }),
  );
  expect(screen.getByText("sessions section")).toBeTruthy();
  expect(screen.queryByText("managing bob")).toBeNull();
});
