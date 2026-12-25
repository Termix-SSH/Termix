import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "playwright/test";

const run = fileURLToPath(new URL("../.run", import.meta.url));
export const stateFile = (username: string) =>
  path.join(run, "sessions", `${username}.json`);

export async function fillLogin(
  page: Page,
  account: { username: string; password: string },
) {
  await page.locator("#login-user").fill(account.username);
  await page.locator("#login-pass").fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

export async function signIn(
  page: Page,
  account: { username: string; password: string },
) {
  await page.goto("/");
  await fillLogin(page, account);
  await expect(page.locator("aside").first()).toBeVisible({ timeout: 60_000 });
}
