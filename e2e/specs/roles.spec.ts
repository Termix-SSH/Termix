import { expect, test, type Page } from "playwright/test";
import { Api } from "../lib/api.ts";
import { admin, HOSTS, normal, viewer } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import {
  home,
  hostRow,
  openHost,
  openPage,
  openSettings,
  places,
} from "../lib/ui.ts";

const SERVER_PLACES = ["Users and roles", "Login", "Security", "Data"];

async function menuOf(page: Page) {
  await home(page);
  await openPage(page, "Hosts");
  await hostRow(page, HOSTS.ssh)
    .first()
    .getByRole("button", { name: "More actions" })
    .click();
  await expect(page.getByRole("menuitem", { name: "Terminal" })).toBeVisible();
}

const refused = (promise: Promise<unknown>) =>
  expect(promise).rejects.toThrow(/: (403|404) /);

test.describe("admin", () => {
  test.use({ storageState: stateFile(admin.username) });
  test("runs the server", async ({ page }) => {
    await home(page);
    await shot(page, "roles", "admin-dashboard");
    for (const place of SERVER_PLACES) {
      await openSettings(page, place);
      await shot(
        page,
        "roles",
        `admin-${place.toLowerCase().replaceAll(" ", "-")}`,
      );
    }
    await openSettings(page, "Users and roles");
    for (const { username } of [admin, normal, viewer])
      await expect(
        page
          .getByText(username, { exact: true })
          .locator("visible=true")
          .first(),
      ).toBeVisible();
  });
});

test.describe("normal user", () => {
  test.use({ storageState: stateFile(normal.username) });
  test("owns hosts, does not run the server", async ({ page }) => {
    await menuOf(page);
    for (const name of ["Edit", "Share"])
      await expect(page.getByRole("menuitem", { name })).toBeVisible();
    await shot(page, "roles", "normal-host-menu", { menu: true });
    await page.keyboard.press("Escape");
    await openSettings(page, "Account");
    for (const place of SERVER_PLACES)
      await expect(
        places(page).getByRole("button", { name: place, exact: true }),
      ).toHaveCount(0);
    await shot(page, "roles", "normal-settings");

    const api = await Api.login(normal);
    await refused(
      api.call("POST", "/users/admin-create", {
        username: "e2e-extra",
        password: normal.password,
      }),
    );
    await refused(
      api.call("POST", "/users/make-admin", { username: normal.username }),
    );
  });
});

test.describe("view only", () => {
  test.use({ storageState: stateFile(viewer.username) });
  test("opens a shared host, cannot change it", async ({ page }) => {
    await menuOf(page);
    for (const name of [/^Edit/, /^Share/, /^Delete/])
      await expect(page.getByRole("menuitem", { name })).toHaveCount(0);
    await shot(page, "roles", "view-only-host-menu", { menu: true });
    await openHost(page, HOSTS.ssh, "Terminal");
    await expect(page.locator(".xterm").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit host" })).toHaveCount(
      0,
    );
    await shot(page, "roles", "view-only-terminal");

    const api = await Api.login(viewer);
    const { userId } = await api.call<{ userId: string }>("GET", "/users/me");
    const hosts = await api.call<{ id: number; name: string }[]>(
      "GET",
      "/host/db/host",
    );
    const host = hosts.find(({ name }) => name === HOSTS.ssh)!;
    await refused(
      api.call("PUT", `/host/db/host/${host.id}`, { ...host, name: "taken" }),
    );
    await refused(api.call("DELETE", `/host/db/host/${host.id}`));
    await refused(
      api.call("POST", `/rbac/host/${host.id}/share`, {
        targets: [{ type: "user", id: userId }],
        permissionLevel: "manage",
      }),
    );
  });
});
