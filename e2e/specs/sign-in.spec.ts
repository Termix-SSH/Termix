import { expect, test } from "playwright/test";
import { coded } from "../lib/env.ts";
import { renew } from "../lib/seed.ts";
import { fillLogin, signIn } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { totp } from "../lib/totp.ts";
import { openSettings } from "../lib/ui.ts";

test.beforeEach(async () => {
  if (test.info().retry) await renew(coded);
});

test("password: a wrong one is refused, the right one opens Termix", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#login-user")).toBeVisible();
  await shot(page, "sign-in", "login-empty");
  await fillLogin(page, { ...coded, password: "not-the-password" });
  await expect(
    page.getByText("Wrong username or password").first(),
  ).toBeVisible();
  await expect(page.locator("aside")).toHaveCount(0);
  await shot(page, "sign-in", "login-wrong-password");
  await fillLogin(page, coded);
  await expect(page.locator("aside").first()).toBeVisible();
  await shot(page, "sign-in", "first-start");

  await page
    .getByRole("button", { name: /^Account menu/ })
    .first()
    .click();
  await shot(page, "sign-in", "account-menu", { menu: true });
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.locator("#login-user")).toBeVisible();
  await page.reload();
  await expect(page.locator("#login-user")).toBeVisible();
});

test("authenticator app: turn on, sign in with a code, turn off", async ({
  page,
}) => {
  await signIn(page, coded);
  await openSettings(page, "Account");
  await page.getByRole("button", { name: "Enable", exact: true }).click();
  const secret = page.locator(".select-all").first();
  await expect(secret).toHaveText(/^[A-Z2-7]{16,}$/);
  const key = await secret.innerText();
  await shot(page, "sign-in", "authenticator-setup");
  await page.getByRole("button", { name: "Continue to verify" }).click();
  const code = page.getByPlaceholder("000000");
  await code.fill("000000");
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.getByText("Backup codes")).toHaveCount(0);
  await code.fill(totp(key));
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.getByText("Backup codes", { exact: true })).toBeVisible();
  const backup = await page.locator(".grid-cols-2 > span").allInnerTexts();
  expect(backup.length).toBeGreaterThan(3);
  await shot(page, "sign-in", "authenticator-backup-codes");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(
    page.getByText("Two-factor authentication is on").first(),
  ).toBeVisible();

  // The password alone no longer opens it.
  await page.context().clearCookies();
  await page.goto("/");
  await fillLogin(page, coded);
  const ask = page.getByRole("textbox", {
    name: "Enter verification code",
  });
  await expect(ask).toBeVisible();
  // Only what this account set up.
  await expect(page.getByRole("button", { name: "Security key" })).toHaveCount(
    0,
  );
  await expect(page.locator("aside")).toHaveCount(0);
  await shot(page, "sign-in", "code");
  await ask.fill(totp(key, 1));
  await page.keyboard.press("Enter");
  await expect(page.locator("aside").first()).toBeVisible();

  await openSettings(page, "Account");
  await page.getByRole("button", { name: "Disable", exact: true }).click();
  await page
    .getByRole("textbox", { name: "TOTP code or backup code" })
    .fill(backup[0]);
  await page
    .getByRole("button", { name: "Turn off two-factor authentication" })
    .click();
  await expect(page.getByText("Add extra login security")).toBeVisible();
  await page.context().clearCookies();
  await signIn(page, coded);
});
