import { expect, test, type Page } from "playwright/test";
import { ownServer } from "../lib/own-server.ts";
import { fillLogin } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { totp } from "../lib/totp.ts";
import { openSettings } from "../lib/ui.ts";

const admin = { username: "e2e-boss", password: "E2e-Passw0rd!boss" };
const HTML = '<b>Staff only</b> <a href="https://example.com">x</a>';
const LONG = "W".repeat(120);
const TEXT = `Authorized use only\n${HTML}\n${LONG}`;

const note = (page: Page) => page.locator("[data-sign-in-message]");

async function signOut(page: Page) {
  await page.context().clearCookies();
  await page.goto("/");
  await expect(page.locator("#login-user")).toBeVisible();
}

// Its own server: the message shows to everyone, and other tests share theirs.
test("an admin's message shows on every sign in screen", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const server = await ownServer();
  try {
    const context = await browser.newContext({
      baseURL: server.url,
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    await page.goto("/");
    await page.locator("#register-user").fill(admin.username);
    await page.locator("#register-pass").fill(admin.password);
    await page.locator("#register-confirm").fill(admin.password);
    await page
      .getByRole("button", { name: "Create account", exact: true })
      .click();
    // A new server asks for the first host.
    await page
      .getByRole("dialog", { name: "First run" })
      .getByRole("button", { name: "Skip", exact: true })
      .click({ timeout: 60_000 });

    await openSettings(page, "Login");
    await page.locator("[data-advanced] > summary").first().click();
    const field = page.getByRole("textbox", { name: "Sign in page message" });
    await expect(field).toBeEnabled();
    await field.fill(TEXT);
    await page
      .locator('[data-setting="login.message"]')
      .getByRole("button", { name: "Save" })
      .click();
    await expect(
      page.getByText("Saved", { exact: true }).first(),
    ).toBeVisible();
    await shot(page, "sign-in", "message-setting");

    // The sign in screen, without moving when the message arrives.
    let arrive = () => {};
    const held = new Promise<void>((done) => (arrive = done));
    await page.route("**/users/sign-in-message", async (route) => {
      await held;
      await route.continue();
    });
    await signOut(page);
    const user = page.locator("#login-user");
    const before = await user.boundingBox();
    await expect(note(page)).toHaveCount(0);
    arrive();
    await expect(note(page)).toHaveText(TEXT, { useInnerText: true });
    await expect(note(page).locator("*")).toHaveCount(0);
    expect(await user.boundingBox()).toEqual(before);
    await page.unroute("**/users/sign-in-message");
    await shot(page, "sign-in", "message");

    await page.setViewportSize({ width: 390, height: 844 });
    await note(page).scrollIntoViewIfNeeded();
    await expect(note(page)).toBeInViewport();
    const wider = await note(page).evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    expect(wider).toBe(0);
    const box = await note(page).boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.getByRole("button", { name: "Sign up", exact: true }).click();
    await expect(page.locator("#register-user")).toBeVisible();
    await expect(note(page)).toBeVisible();

    await signOut(page);
    await page.getByRole("button", { name: /Forgot password/ }).click();
    await expect(page.locator("#login-user")).toHaveCount(0);
    await expect(note(page)).toBeVisible();

    // The second step, with an authenticator app turned on.
    await signOut(page);
    await fillLogin(page, admin);
    await openSettings(page, "Account");
    await page.getByRole("button", { name: "Enable", exact: true }).click();
    const secret = page.locator(".select-all").first();
    await expect(secret).toHaveText(/^[A-Z2-7]{16,}$/);
    const key = await secret.innerText();
    await page.getByRole("button", { name: "Continue to verify" }).click();
    await page.getByPlaceholder("000000").fill(totp(key));
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(page.getByText("Backup codes", { exact: true })).toBeVisible();
    await signOut(page);
    await fillLogin(page, admin);
    await expect(
      page.getByRole("textbox", { name: "Enter verification code" }),
    ).toBeVisible();
    await expect(note(page)).toBeVisible();
    await shot(page, "sign-in", "message-code");

    // A request that fails leaves signing in as it was.
    await page.route("**/users/sign-in-message", (route) => route.abort());
    await signOut(page);
    await expect(note(page)).toHaveCount(0);
    await fillLogin(page, admin);
    await expect(
      page.getByRole("textbox", { name: "Enter verification code" }),
    ).toBeVisible();
    await context.close();
  } finally {
    await server.stop();
  }
});
