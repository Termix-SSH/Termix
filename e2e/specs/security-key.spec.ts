import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "playwright/test";
import { ownServer } from "../lib/own-server.ts";
import { fillLogin } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { totp } from "../lib/totp.ts";
import { inDialog, openSettings } from "../lib/ui.ts";

const owner = { username: "e2e-keys", password: "E2e-Passw0rd!keys" };

// The last part changes the login rules for everyone, so it has its own server.
let server: Awaited<ReturnType<typeof ownServer>> | undefined;
let context: BrowserContext;
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  server = await ownServer();
  await open(browser, server.url);
  await api("POST", "/users/create", owner);
});

test.afterAll(async () => {
  await context?.close();
  await server?.stop();
});

/** A page with a security key plugged in that taps itself when asked. */
async function open(browser: Browser, baseURL: string) {
  context = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 900 },
  });
  page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "usb",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

async function api(method: string, route: string, data: unknown) {
  const answer = await page.request.fetch(`/__termix_api/30001${route}`, {
    method,
    data,
    headers: { origin: server!.url },
  });
  expect(answer.ok(), `${method} ${route}: ${await answer.text()}`).toBe(true);
}

const button = (name: string) =>
  page.getByRole("button", { name, exact: true });
const inside = () => expect(page.locator("aside").first()).toBeVisible();

async function toLogin() {
  await context.clearCookies();
  await page.goto("/");
  await expect(page.locator("#login-user")).toBeVisible();
}

async function removeOnlyKey() {
  await button("Delete passkey").click();
  await inDialog(page, "Delete").click();
  await expect(button("Delete passkey")).toHaveCount(0);
}

test("security key: add, sign in with it, turn off, remove", async () => {
  await toLogin();
  await fillLogin(page, owner);
  await inside();
  await openSettings(page, "Account");

  // Without a key the only way on is adding one.
  await expect(page.getByText("No passkeys yet")).toBeVisible();
  await expect(button("Turn on")).toHaveCount(0);
  await button("Add a security key").click();
  await expect(button("Turn off")).toBeVisible();
  await expect(button("Delete passkey")).toHaveCount(1);
  await shot(page, "sign-in", "security-key-on");

  // The password alone no longer opens it.
  await toLogin();
  await fillLogin(page, owner);
  await expect(
    page.getByText("Use your security key or passkey to continue."),
  ).toBeVisible();
  await expect(page.locator("aside")).toHaveCount(0);
  await shot(page, "sign-in", "security-key-step");
  await page
    .getByRole("button", { name: /security key/i })
    .last()
    .click();
  await inside();

  await openSettings(page, "Account");
  await button("Turn off").click();
  await expect(button("Turn on")).toBeVisible();
  await toLogin();
  await fillLogin(page, owner);
  await inside();

  // On again with the key that is there. Without its last key it goes off.
  await openSettings(page, "Account");
  await button("Turn on").click();
  await expect(button("Turn off")).toBeVisible();
  await removeOnlyKey();
  await expect(button("Add a security key")).toBeVisible();
  await toLogin();
  await fillLogin(page, owner);
  await inside();
});

test("passkey: add, sign in without a password, remove", async () => {
  await openSettings(page, "Account");
  await button("Add passkey").click();
  await expect(button("Delete passkey")).toHaveCount(1);
  await expect(button("Turn on")).toBeVisible();
  await toLogin();
  await page.getByRole("button", { name: /passkey/i }).click();
  await inside();
  await openSettings(page, "Account");
  await removeOnlyKey();
});

test("a backup code signs in when the key is lost", async () => {
  await button("Add a security key").click();
  await expect(button("Turn off")).toBeVisible();
  await button("Enable").click();
  const secret = await page.locator(".select-all").first().innerText();
  await button("Continue to verify").click();
  await page.getByPlaceholder("000000").fill(totp(secret));
  await button("Verify").click();
  // The key is in use already, so it is asked for first.
  await inDialog(page, "Use security key").click();
  const codes = page.locator(".grid-cols-2 > span");
  await expect(codes.first()).toBeVisible();
  const [first, second] = await codes.allInnerTexts();
  await button("Done").click();

  await toLogin();
  await fillLogin(page, owner);
  await page.getByRole("radio", { name: "Authenticator code" }).click();
  await page
    .getByRole("textbox", { name: "Enter verification code" })
    .fill(first);
  await page.keyboard.press("Enter");
  await inside();

  await openSettings(page, "Account");
  await button("Disable").click();
  await page
    .getByRole("textbox", { name: "TOTP code or backup code" })
    .fill(second);
  await button("Turn off two-factor authentication").click();
  await removeOnlyKey();
  await toLogin();
  await fillLogin(page, owner);
  await inside();
});

test("a key can be added when an admin demands a second factor", async () => {
  await api("PUT", "/plugins/login-security/settings/admin", {
    secondFactor: "always",
  });
  await toLogin();
  await fillLogin(page, owner);
  await expect(page.locator("#second-factor-setup-title")).toBeVisible();
  await expect(page.locator("aside")).toHaveCount(0);
  await shot(page, "sign-in", "second-factor-setup");
  await button("Add a security key").click();
  await button("Continue").click();
  await inside();
});
