import { expect, test, type Page } from "playwright/test";
import { normal } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { home, openPage } from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });

/**
 * Opens these pages as tabs, with the tab bar on for this browser only, so
 * other tests of the same account keep their layout.
 */
async function openTabs(
  page: Page,
  names: string[],
  layout: Record<string, unknown> = {},
) {
  await page.route("**/ui-preferences", (route) =>
    route.fulfill({
      json: { preferences: { layout: { tabBar: "top", ...layout } } },
    }),
  );
  await home(page);
  for (const name of names) await openPage(page, name);
}

// Only the bar's tabs, not the ones inside a page. The open list hides the
// rest of the page from roles.
const tab = (page: Page, name: string) =>
  page
    .locator("[data-slot=bar-tab]")
    .getByRole("tab", { name, exact: true, includeHidden: true });
const row = (page: Page, name: string) =>
  page.getByRole("menuitem", { name: new RegExp(`^${name}`) });
const closeIn = (page: Page, name: string) =>
  row(page, name).getByRole("button", { name: "Close" });

test("the list of all tabs closes several without leaving the one in front", async ({
  page,
}) => {
  await openTabs(page, ["Hosts", "Credentials", "Connections", "Snippets"]);
  await page.getByRole("button", { name: "All tabs" }).click();
  await shot(page, "tabs", "all-tabs", { menu: true });

  for (const name of ["Hosts", "Credentials"]) {
    await closeIn(page, name).click();
    await expect(row(page, name)).toHaveCount(0);
  }
  await row(page, "Connections").click({ button: "middle" });
  await expect(row(page, "Connections")).toHaveCount(0);
  await expect(row(page, "Snippets")).toBeVisible();
  await expect(tab(page, "Snippets")).toHaveAttribute("aria-selected", "true");

  // The last tab that can close takes the list with it.
  await row(page, "Snippets").focus();
  await page.keyboard.press("Delete");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(tab(page, "Snippets")).toHaveCount(0);
});

test("closing Find anything puts the focus back where it was", async ({
  page,
}) => {
  await openTabs(page, ["Hosts"]);
  const allTabs = page.getByRole("button", { name: "All tabs" });
  const find = page.getByRole("dialog", { name: "Find anything" });
  await allTabs.focus();
  await page.keyboard.press("Control+k");
  await expect(find.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(find).toHaveCount(0);
  await expect(allTabs).toBeFocused();
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("a long press on a tab without a close button can close it", async ({
    page,
  }) => {
    await openTabs(page, ["Hosts"], { tabCloseButton: false });
    const hosts = tab(page, "Hosts");
    // The bar hides its buttons from roles, so ask for hidden ones too.
    await expect(
      page
        .locator("[data-slot=bar-tab]")
        .getByRole("button", { name: "Close", includeHidden: true }),
    ).toHaveCount(0);

    const box = (await hosts.boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    const close = page.getByRole("menuitem", { name: "Close", exact: true });
    await expect(close).toBeVisible();
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await close.click();
    await expect(hosts).toHaveCount(0);
  });
});
