import { expect, test, type Page } from "playwright/test";
import { HOSTS, normal } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { inDialog, menuItem, openHost } from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });

const NAME = "E2E morning";
const barTab = (page: Page, name: string | RegExp) =>
  page
    .locator("[data-slot=bar-tab]")
    .getByRole("tab", { name, exact: true, includeHidden: true });
const screen = (page: Page) => page.locator(".xterm-accessibility-tree");

async function openWorkspaces(page: Page) {
  await page.getByRole("button", { name: "All tabs" }).click();
  await menuItem(page, "Workspaces").click();
  await expect(page.getByRole("dialog", { name: "Workspaces" })).toBeVisible();
}

/** The text copy of the terminal, which stays on once it is turned on. */
async function readTerminal(page: Page) {
  const input = page.getByRole("textbox", { name: "Terminal input" });
  await expect(input).toBeAttached();
  await input.focus();
  const turnOn = page.getByRole("button", {
    name: "Turn on screen reader mode",
  });
  if ((await screen(page).count()) === 0) {
    await turnOn.focus();
    await page.keyboard.press("Enter");
  }
  await expect(screen(page)).toContainText("$");
  await input.focus();
}

test("a split with a group comes back, with the terminal in its folder", async ({
  page,
}) => {
  await page.route("**/ui-preferences", (route) =>
    route.fulfill({ json: { preferences: { layout: { tabBar: "top" } } } }),
  );
  // A host opens on its metrics, so this makes two tabs.
  await openHost(page, HOSTS.ssh, "Terminal");
  await readTerminal(page);
  await page.keyboard.type("cd /var/log && echo moved-$((6*7))\n");
  await expect(screen(page)).toContainText("moved-42");

  await barTab(page, HOSTS.ssh).last().click({ button: "right" });
  await menuItem(page, "Split right").click();
  await page
    .getByText("Host metrics", { exact: true })
    .filter({ visible: true })
    .last()
    .click();
  await expect(barTab(page, HOSTS.ssh)).toHaveCount(0);
  const split = barTab(page, /^Split 1/);
  await split.click({ button: "right" });
  await menuItem(page, "Group").click();
  await menuItem(page, "New group").click();
  await page.getByPlaceholder("Group name").fill("Prod");
  await page.keyboard.press("Enter");
  const group = page.getByRole("tab", { name: /^Group Prod/ });
  await expect(group).toBeVisible();

  await openWorkspaces(page);
  await page.getByLabel("Name for the tabs open now").fill(NAME);
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: `Open ${NAME}` }),
  ).toBeVisible();
  await expect(page.getByText("2 tabs", { exact: true })).toBeVisible();
  await shot(page, "workspaces", "dialog");
  await page.keyboard.press("Escape");

  await split.click({ button: "right" });
  await menuItem(page, /^Close/).click();
  await expect(split).toHaveCount(0);
  // Its two panes are tabs again.
  const left = barTab(page, HOSTS.ssh);
  await expect(left).toHaveCount(2);
  await left.first().click({ button: "middle" });
  await expect(left).toHaveCount(1);
  await left.first().click({ button: "middle" });
  await expect(left).toHaveCount(0);

  await openWorkspaces(page);
  await page.getByRole("button", { name: `Open ${NAME}` }).click();
  await expect(split).toHaveAttribute("aria-selected", "true");
  await expect(group).toBeVisible();
  await readTerminal(page);
  await page.keyboard.type("echo at-$PWD\n");
  await expect(screen(page)).toContainText("at-/var/log");

  // A host that is gone and a tool this app doesn't have are left out.
  await page.route(/\/plugin-api\/saved-workspaces\/\d+$/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    const [tab] = json.payload.tabs;
    json.payload.tabs.push(
      { ...tab, slotId: "x", hostSyncId: "gone", hostNameSnapshot: "old-web" },
      { ...tab, slotId: "y", type: "gone-plugin", label: "Old notes" },
    );
    await route.fulfill({ response, json });
  });
  await openWorkspaces(page);
  await page.getByRole("button", { name: `Open ${NAME}` }).click();
  await inDialog(page, "Close and open").click();
  await expect(page.getByText(/Old notes, old-web/)).toBeVisible();
  await expect(split).toHaveAttribute("aria-selected", "true");

  await openWorkspaces(page);
  await page.getByText(NAME, { exact: true }).click({ button: "right" });
  await menuItem(page, "Delete").click();
  await expect(inDialog(page, "Delete")).toBeFocused();
  await shot(page, "workspaces", "delete");
  await page.keyboard.press("Enter");
  await expect(page.getByText("No saved workspaces yet")).toBeVisible();
});
