import { expect, test, type Page } from "playwright/test";
import { ownServer } from "../lib/own-server.ts";
import { fillLogin } from "../lib/session.ts";
import { openSettings } from "../lib/ui.ts";

const admin = { username: "e2e-boss", password: "E2e-Passw0rd!boss" };
const worker = { username: "e2e-worker", password: "E2e-Passw0rd!work" };
// One black pixel.
const LOGO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC",
  "base64",
);

// Where the preview hands the API on.
const API = "/__termix_api/30001";

const row = (page: Page, id: string) =>
  page.locator(`[data-setting="${id}"]`).first();

/** Opens a settings page with every Advanced part unfolded. */
async function openPlace(page: Page, name: string) {
  await openSettings(page, name);
  const folded = page.locator("[data-advanced]:not([open]) > summary");
  await expect(page.locator("[data-advanced]").first()).toBeVisible();
  while (await folded.count()) await folded.first().click();
}

// Its own server: the name, the defaults and the sign-in key are everyone's.
test("what an admin sets for everyone reaches the other people", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const server = await ownServer();
  try {
    const options = {
      baseURL: server.url,
      viewport: { width: 1440, height: 900 },
    };
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await page.goto("/");
    await page.locator("#register-user").fill(admin.username);
    await page.locator("#register-pass").fill(admin.password);
    await page.locator("#register-confirm").fill(admin.password);
    await page
      .getByRole("button", { name: "Create account", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "First run" })
      .getByRole("button", { name: "Skip", exact: true })
      .click({ timeout: 60_000 });
    const added = await context.request.post(`${API}/users/admin-create`, {
      data: worker,
      headers: { origin: server.url },
    });
    expect(added.ok(), await added.text()).toBe(true);

    await openPlace(page, "Look");
    await row(page, "look.appName").getByRole("textbox").fill("Lab box");
    await row(page, "look.tagline").getByRole("textbox").fill("Only for us");
    await row(page, "look.logo")
      .locator("input[type=file]")
      .setInputFiles({ name: "l.png", mimeType: "image/png", buffer: LOGO });
    await page
      .getByRole("main")
      .getByRole("button", { name: "Save", exact: true })
      .last()
      .click();
    await expect(page.getByText("Branding saved")).toBeVisible();

    await openPlace(page, "Layout");
    const lock = row(page, "layout.everyoneLock").getByRole("switch");
    await lock.click();
    await expect(lock).toBeChecked();
    await page
      .getByRole("main")
      .getByRole("button", { name: "Save", exact: true })
      .last()
      .click();

    await expect(page.getByText("Interface defaults saved")).toBeVisible();

    const other = await browser.newContext(options);
    const theirs = await other.newPage();
    await theirs.goto("/");
    await expect(theirs.locator("#login-user")).toBeVisible();
    await expect(theirs.getByText("Lab box", { exact: true })).toBeVisible();
    await expect(
      theirs.getByText("Only for us", { exact: true }),
    ).toBeVisible();
    await expect(theirs.locator('img[src^="data:image/"]')).toBeVisible();
    await fillLogin(theirs, worker);
    await expect(theirs.locator("aside").first()).toBeVisible({
      timeout: 60_000,
    });
    await openPlace(theirs, "Layout");
    await expect(
      row(theirs, "layout.preset").getByRole("combobox"),
    ).toBeDisabled();

    // A new key ends every session at once.
    await openPlace(page, "Security");
    await row(page, "security.newSignInKey").getByRole("button").click();
    const ask = page.locator("[role=dialog],[role=alertdialog]").last();
    const password = ask.locator("input[type=password]");
    if (await password.count()) await password.fill(admin.password);
    await ask.getByRole("button").last().click();
    await expect
      .poll(async () => (await other.request.get(`${API}/users/me`)).status(), {
        timeout: 30_000,
      })
      .toBe(401);
    await theirs.goto("/");
    await fillLogin(theirs, worker);
    await expect(theirs.locator("aside").first()).toBeVisible({
      timeout: 60_000,
    });
    await context.close();
    await other.close();
  } finally {
    await server.stop();
  }
});
