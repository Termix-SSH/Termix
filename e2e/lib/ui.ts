import { expect, type Page } from "playwright/test";

/** Goes to the start page as the account the test uses. */
export async function home(page: Page) {
  await page.goto("/");
  await expect(page.locator("aside").first()).toBeVisible({ timeout: 60_000 });
}

/** Opens one tool of a host from the start page. */
export async function openHost(page: Page, name: string, tool: string) {
  await home(page);
  await page
    .getByRole("main")
    .getByRole("button", { name: new RegExp(name) })
    .first()
    .click();
  const tab = page.getByRole("tab", { name: tool, exact: true }).first();
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** Opens a page from the Pages menu. */
export async function openPage(page: Page, name: string) {
  // A screen that just opened can take the focus, which closes the menu.
  await expect(async () => {
    const entry = page
      .locator("[data-area=float]")
      .getByText(name, { exact: true })
      .first();
    if (!(await entry.isVisible()))
      await page.getByRole("button", { name: "Pages" }).first().click();
    await entry.click({ timeout: 2000 });
  }).toPass();
  await expect(
    page.getByRole("heading", { name, exact: true, level: 1 }),
  ).toBeVisible();
}

export const places = (page: Page) =>
  page.getByRole("group", { name: "Places", exact: true });

export async function openSettings(page: Page, place: string) {
  await page
    .locator("aside")
    .getByRole("button", { name: "Settings", exact: true })
    .first()
    .click();
  await places(page).getByRole("button", { name: place, exact: true }).click();
}

export const hostRow = (page: Page, name: string) =>
  page.getByRole("table", { name: "Hosts" }).getByRole("row", { name });

export const menuItem = (page: Page, name: string | RegExp) =>
  page.getByRole("menuitem", { name }).first();

/** The confirm button of the dialog that is open. */
export const inDialog = (page: Page, name: string | RegExp) =>
  page
    .locator("[role=dialog],[role=alertdialog]")
    .last()
    .getByRole("button", { name });
