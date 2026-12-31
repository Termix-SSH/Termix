import { expect, test } from "playwright/test";
import { target } from "../lib/env.ts";
import { ownServer } from "../lib/own-server.ts";
import { shot } from "../lib/shot.ts";

const account = { username: "e2e-first", password: "E2e-Passw0rd!first" };

const screens = [
  { name: "wide", viewport: { width: 1440, height: 900 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
];

for (const screen of screens) {
  test(`a new server gets to a terminal in three clicks, ${screen.name}`, async ({
    browser,
  }) => {
    const server = await ownServer();
    try {
      const context = await browser.newContext({
        baseURL: server.url,
        viewport: screen.viewport,
        storageState: undefined,
      });
      const page = await context.newPage();
      await page.goto("/");
      await page.locator("#register-user").fill(account.username);
      await page.locator("#register-pass").fill(account.password);
      await page.locator("input[type=password]").nth(1).fill(account.password);
      await page.getByRole("button", { name: "Create account" }).click();

      const first = page.getByRole("dialog", { name: "First run" });
      const address = first.getByLabel("IP or hostname");
      await expect(address).toBeFocused();
      await address.fill(target.host);
      await first.getByPlaceholder("root").fill(target.user);
      const password = first.locator("input[type=password]").first();
      await password.fill(target.password);
      // Nothing runs off the side of a small screen.
      const box = await address.boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(screen.viewport.width);
      await shot(page, "first-run", "host");
      await password.press("Enter");

      await page.getByRole("button", { name: "Accept & continue" }).click();
      await expect(
        page.getByRole("textbox", { name: "Terminal input" }),
      ).toBeAttached();
      await expect(first).toBeHidden();
      await context.close();
    } finally {
      await server.stop();
    }
  });
}
