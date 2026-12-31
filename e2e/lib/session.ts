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
  const button = page.getByRole("button", { name: "Sign in", exact: true });
  for (let tries = 0; tries < 3; tries++) {
    const answered = page.waitForResponse((response) =>
      response.url().endsWith("/users/login"),
    );
    await button.click();
    const answer = await answered;
    if (answer.status() !== 429) return;
    // Every spec signs in from one address, so the server may ask for a wait.
    const { retryAfter = 5 } = (await answer.json()) as { retryAfter?: number };
    await page.waitForTimeout((retryAfter + 1) * 1000);
  }
}

export async function signIn(
  page: Page,
  account: { username: string; password: string },
) {
  await page.goto("/");
  await fillLogin(page, account);
  await expect(page.locator("aside").first()).toBeVisible({ timeout: 60_000 });
}
