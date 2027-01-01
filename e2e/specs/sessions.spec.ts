import { expect, test, type Page } from "playwright/test";
import { admin, HOSTS, normal } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import {
  home,
  menuItem,
  openHost,
  readTerminal,
  terminalInput,
  terminalLines,
} from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });

/** Opens a terminal whose lines can be read as text. */
async function openShell(page: Page) {
  await openHost(page, HOSTS.ssh, "Terminal");
  await readTerminal(page);
}

async function tools(page: Page, item: RegExp | string) {
  await page.getByRole("button", { name: "Tools", exact: true }).click();
  await menuItem(page, item).click();
}

test("Find from the Tools menu takes the keyboard", async ({ page }) => {
  await openShell(page);
  await tools(page, "Find");
  const find = page.getByPlaceholder("Find", { exact: true });
  await expect(find).toBeFocused();
  await page.keyboard.type("E2E");
  await expect(find).toHaveValue("E2E");
  await page.keyboard.press("Escape");
  await expect(find).toHaveCount(0);
});

test("a guest with the link watches a recorded session", async ({
  page,
  browser,
}) => {
  await openShell(page);
  await tools(page, /Record this session/);
  await expect(terminalInput(page)).toBeFocused();
  await page.keyboard.type("echo seen-$((6*7))\n");
  await expect(terminalLines(page)).toContainText("seen-42");

  await tools(page, /^Share/);
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=password]").fill("e2e-guest-password");
  await dialog.getByRole("button", { name: "Create link" }).click();
  const link = dialog.locator("input[readonly]").first();
  await expect(link).toHaveValue(/view=shared/);

  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  try {
    const guest = await context.newPage();
    await guest.goto(await link.inputValue());
    const password = guest.locator("input[type=password]");
    await password.fill("not-the-password");
    await password.press("Enter");
    await expect(guest.getByText("Wrong password")).toBeVisible();
    await password.fill("e2e-guest-password");
    await password.press("Enter");
    await expect(guest.getByText("View only")).toBeVisible();
    await expect(guest.getByText("Recording", { exact: true })).toBeVisible();
    await shot(guest, "sessions", "guest");
  } finally {
    await context.close();
  }
});

test("a shell keeps running after the browser is closed", async ({
  browser,
}) => {
  // Opening a session takes it from the window that has it, so this uses the
  // account no other test opens a terminal with.
  const options = { storageState: stateFile(admin.username) };
  const first = await browser.newContext(options);
  const before = await first.newPage();
  await openShell(before);
  await before.keyboard.type("KEPT=e2e-kept; echo set-$((1+1))\n");
  await expect(terminalLines(before)).toContainText("set-2");
  await first.close();

  const second = await browser.newContext(options);
  try {
    const page = await second.newPage();
    await home(page);
    await page.getByRole("button", { name: /connected hosts?$/ }).click();
    await page
      .locator("[data-area=float]")
      .getByText(new RegExp(`${HOSTS.ssh}.*still running`))
      .last()
      .click();
    await readTerminal(page);
    await page.keyboard.type("echo got-$KEPT\n");
    await expect(terminalLines(page)).toContainText("got-e2e-kept");
    await page.keyboard.type("exit\n");
  } finally {
    await second.close();
  }
});
