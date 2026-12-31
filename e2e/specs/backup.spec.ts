import { expect, test } from "playwright/test";
import { admin, HOSTS } from "../lib/env.ts";
import { ownServer } from "../lib/own-server.ts";
import { fillLogin, stateFile } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { home, inDialog, openPage, openSettings } from "../lib/ui.ts";

test.use({ storageState: stateFile(admin.username) });

const PASSPHRASE = "a passphrase for the test";

test("a full backup comes back on an empty server", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(300_000);
  await home(page);
  await openSettings(page, "Data");
  const passphrase = (name: string) =>
    page.getByRole("textbox", { name, exact: true });
  await passphrase("Passphrase").fill("short");
  await page.getByRole("button", { name: "Back up now" }).click();
  await expect(page.getByText("Use at least 12 characters")).toBeVisible();
  await passphrase("Passphrase").fill(PASSPHRASE);
  await passphrase("Passphrase again").fill(PASSPHRASE);
  await shot(page, "backup", "form");
  const list = page.getByRole("group", { name: "Backups on this server" });
  const rows = list.getByRole("button", { name: "Download" });
  const before = await rows.count();
  await page.getByRole("button", { name: "Back up now" }).click();
  await passphrase("Your password").fill(admin.password);
  await page.getByRole("button", { name: "Back up now" }).click();
  await expect(rows).toHaveCount(before + 1, { timeout: 120_000 });
  await shot(page, "backup", "made");
  const saved = page.waitForEvent("download");
  await rows.first().click();
  const file = info.outputPath("server.backup");
  await (await saved).saveAs(file);

  // A restore needs an empty server, so the one under test stays as it is.
  const other = await ownServer();
  try {
    const context = await browser.newContext({
      baseURL: other.url,
      storageState: undefined,
      viewport: { width: 1440, height: 900 },
    });
    const next = await context.newPage();
    await next.goto("/");
    await next.getByRole("button", { name: "Restore it" }).click();
    await next.locator("input[type=file]").setInputFiles(file);
    const secret = next.locator("#restore-passphrase");
    await secret.fill("the wrong passphrase");
    await shot(next, "backup", "restore");
    const start = next.getByRole("button", { name: "Restore", exact: true });
    await start.click();
    await expect(next.getByText(/Wrong passphrase/)).toBeVisible();
    await shot(next, "backup", "restore-wrong-passphrase");
    await secret.fill(PASSPHRASE);
    await start.click();
    await expect(next.getByText("The backup is restored.")).toBeVisible({
      timeout: 120_000,
    });
    await shot(next, "backup", "restored");
    await next.getByRole("button", { name: "Sign in", exact: true }).click();
    await fillLogin(next, admin);
    await expect(next.locator("aside").first()).toBeVisible();
    await openPage(next, "Hosts");
    await expect(next.getByRole("row", { name: HOSTS.ssh })).toBeVisible();
    await context.close();
  } finally {
    await other.stop();
  }

  await list.getByRole("button", { name: "Delete" }).first().click();
  await inDialog(page, "Delete").click();
  await expect(rows).toHaveCount(before);
});
