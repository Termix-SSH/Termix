import { expect, test } from "playwright/test";
import { normal } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { home, openSettings } from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });

test("closing the theme editor hands focus back to what opened it", async ({
  page,
}) => {
  await home(page);
  await openSettings(page, "Look");
  const make = page.getByRole("button", {
    name: "Make your own theme from this one",
  });
  await make.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape");
  await expect(make).toBeFocused();
});

test("a picked interface font stays after a reload", async ({ page }) => {
  await home(page);
  await page.evaluate(() => localStorage.setItem("termix-ui-font", "inter"));
  await page.reload();
  await expect(page.locator("aside").first()).toBeVisible();
  await page.reload();
  await expect(page.locator("aside").first()).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("termix-ui-font")),
  ).toBe("inter");
});
