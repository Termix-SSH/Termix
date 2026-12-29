/**
 * Dialogs, menus and states on top of SCREENS, for the accessibility run
 * (ui-walk --states). Each run() starts on the dashboard, like in screens.mjs.
 */
import { hostMenu, openSettings } from "./screens.mjs";

const button = (h, name) =>
  h.page.getByRole("button", { name }).filter({ visible: true }).first();
// The sidebar has a More button of its own.
const pageMore = (h) =>
  h.page
    .locator("main")
    .getByRole("button", { name: /^More$/ })
    .filter({ visible: true })
    .first();
const item = (h, name) => h.page.getByRole("menuitem", { name }).first();
const wait = (h, ms = 500) => h.page.waitForTimeout(ms);

async function treeRow(h, name) {
  await h.sidebar();
  await h.page
    .locator("aside [role=treeitem]")
    .filter({ hasText: name })
    .first()
    .waitFor();
  return h.page
    .locator("aside [role=treeitem]")
    .filter({ hasText: name })
    .first();
}

const notes = (h) => h.page.locator('[data-file-path$="notes.txt"]').first();

async function files(h) {
  await h.openHost();
  await h.tool("Files");
  const row = h.page.locator("[data-file-path]").filter({ visible: true });
  await row.first().waitFor({ timeout: 20_000 });
  // The list only draws the rows in view, so a small screen has to scroll.
  await row.first().hover();
  for (let i = 0; i < 40 && !(await notes(h).isVisible()); i++) {
    await h.page.mouse.wheel(0, 200);
    await wait(h, 100);
  }
  await notes(h).waitFor({ timeout: 5_000 });
}

const DESKTOP = ["1440x900"];

export const STATES = [
  {
    id: "find-anything",
    sizes: DESKTOP,
    run: async (h) => {
      await h.page.keyboard.press("Control+k");
      await h.page.getByRole("dialog").getByRole("combobox").fill("e");
      await wait(h, 800);
    },
  },
  {
    id: "tree-open",
    run: async (h) => {
      await (await treeRow(h, "Lab")).click();
      await wait(h);
      await (await treeRow(h, "Testing")).hover();
      await wait(h);
    },
  },
  {
    id: "tree-host-menu",
    sizes: DESKTOP,
    run: async (h) => {
      await (await treeRow(h, "S27 RDP fixture")).click({ button: "right" });
    },
  },
  {
    id: "tree-folder-menu",
    sizes: DESKTOP,
    run: async (h) => {
      await (await treeRow(h, "Lab")).click({ button: "right" });
    },
  },
  {
    id: "tree-select",
    run: async (h) => {
      await h.sidebar();
      await button(h, /^More|List options|Host list menu/).click();
      await wait(h);
      await item(h, "Select hosts").click();
      await (await treeRow(h, "S27 RDP fixture")).click();
      await wait(h);
    },
  },
  {
    id: "tree-arrange",
    run: async (h) => {
      await h.sidebar();
      await button(h, "Unlock drag to rearrange").click();
      await wait(h);
      await button(h, "Move Lab").click();
    },
  },
  {
    id: "hosts-import-menu",
    run: async (h) => {
      await h.morePage("Hosts");
      await pageMore(h).click();
    },
  },
  {
    id: "hosts-export",
    run: async (h) => {
      await h.morePage("Hosts");
      await pageMore(h).click();
      await item(h, /^Export/).click();
    },
  },
  {
    id: "hosts-trash",
    run: async (h) => {
      await h.morePage("Hosts");
      await pageMore(h).click();
      await item(h, "Trash").click();
    },
  },
  {
    id: "hosts-selected",
    run: async (h) => {
      await h.morePage("Hosts");
      await h.page
        .getByRole("checkbox", { name: /Testing/ })
        .first()
        .click();
    },
  },
  {
    id: "hosts-row-menu",
    run: async (h) => {
      await h.morePage("Hosts");
      await h.page
        .getByRole("row", { name: /Testing/ })
        .getByRole("button")
        .last()
        .click();
    },
  },
  {
    id: "host-save-template",
    run: async (h) => {
      await h.morePage("Hosts");
      await h.page
        .getByRole("row", { name: /Testing/ })
        .getByRole("button")
        .last()
        .click();
      await item(h, "Save as template").click();
      await h.page.getByRole("dialog").waitFor();
    },
  },
  {
    id: "host-check",
    run: async (h) => {
      await h.morePage("Hosts");
      await h.page
        .getByRole("row", { name: /Testing/ })
        .getByRole("button")
        .last()
        .click();
      await item(h, /^More$/).click();
      await item(h, "Check connection").click();
      await h.page
        .getByRole("dialog")
        .getByRole("button", { name: "Copy result" })
        .waitFor();
    },
  },
  {
    id: "host-start-from-template",
    run: async (h) => {
      // Answered here, so the walk leaves no template behind.
      await h.page.route("**/host/templates", (route) =>
        route.fulfill({
          json: [
            {
              id: 1,
              syncId: "walk",
              name: "Web server",
              setup: { notes: "From a template" },
              missing: ["credential"],
            },
          ],
        }),
      );
      await h.sidebar();
      await button(h, /add host|new host/i).click();
      await button(h, /Start from|Empty host/).click();
      await h.page.getByRole("menuitemradio", { name: "Web server" }).click();
    },
  },
  {
    id: "host-key-prompt",
    run: async (h) => {
      await h.openHost("Second");
      await h.page.getByRole("dialog").first().waitFor({ timeout: 20_000 });
    },
  },
  {
    id: "connect-error",
    run: async (h) => {
      await h.openHost("Offline");
    },
    wait: 6000,
  },
  {
    id: "terminal-menu",
    sizes: DESKTOP,
    run: async (h) => {
      await h.openHost();
      await h.tool("Terminal");
      await wait(h, 1500);
      await h.page.locator(".xterm").first().click({ button: "right" });
    },
  },
  {
    id: "split",
    sizes: DESKTOP,
    run: async (h) => {
      await h.openHost();
      await h.page
        .getByRole("tab", { name: "Terminal", exact: true })
        .first()
        .click({ button: "right" });
      await wait(h);
      await item(h, /Split right/).click();
    },
    wait: 1500,
  },
  {
    id: "files-menu",
    run: async (h) => {
      await files(h);
      await notes(h).click({ button: "right" });
    },
  },
  {
    id: "files-rename",
    run: async (h) => {
      await files(h);
      await notes(h).click({ button: "right" });
      await wait(h);
      await item(h, "Rename").click();
    },
  },
  {
    id: "files-editor",
    run: async (h) => {
      await files(h);
      await notes(h).dblclick();
    },
    wait: 2500,
  },
  {
    id: "add-tunnel",
    run: async (h) => {
      await h.morePage("Tunnels");
      await button(h, "Add tunnel").click();
    },
  },
  {
    id: "add-snippet",
    run: async (h) => {
      await h.morePage("Snippets");
      await button(h, /New snippet|Add snippet/).click();
    },
    wait: 1500,
  },
  {
    id: "add-credential",
    run: async (h) => {
      await h.morePage("Credentials");
      await button(h, "Add credential").click();
    },
  },
  {
    id: "known-hosts",
    run: async (h) => {
      await h.morePage("Credentials");
      await pageMore(h).click();
      await item(h, "Known hosts").click();
    },
  },
  {
    id: "delete-dialog",
    run: async (h) => {
      await hostMenu(h);
      await item(h, /^Delete/).click();
    },
  },
  {
    id: "share-dialog",
    run: async (h) => {
      await hostMenu(h);
      await item(h, /^Share/).click();
    },
    wait: 1000,
  },
  {
    id: "form-error",
    run: async (h) => {
      await h.sidebar();
      await h.page
        .locator("aside")
        .getByRole("button", { name: /add host|new host/i })
        .first()
        .click();
      await wait(h, 1200);
      await button(h, "Save").click();
    },
  },
  {
    id: "settings-advanced",
    run: async (h) => {
      // The layout is the account's, so the change stays in this window.
      await h.page.route("**/ui-preferences", (route) =>
        route.request().method() === "GET"
          ? route.continue()
          : route.fulfill({ json: { preferences: {} } }),
      );
      await openSettings(h);
      await h.page
        .getByRole("group", { name: "Places", exact: true })
        .getByText("Layout", { exact: true })
        .first()
        .click();
      await wait(h, 800);
      await h.page.locator("details[data-advanced] summary").first().click();
    },
  },
  {
    id: "workspaces",
    run: async (h) => {
      const answer = async (route, body) => route.fulfill({ json: body });
      const saved = { syncId: null, updatedAt: "2026-01-01T00:00:00.000Z" };
      await h.page.route(/\/plugin-api\/saved-workspaces\/?$/, (route) =>
        answer(route, [
          { ...saved, id: 1, name: "Morning check", tabCount: 4 },
          { ...saved, id: 2, name: "Deploy", tabCount: 2 },
        ]),
      );
      await h.page.keyboard.press("Control+k");
      await h.page.getByRole("dialog").getByRole("combobox").fill("Workspaces");
      await h.page
        .getByRole("option", { name: /^Workspaces/ })
        .first()
        .click();
      await h.page
        .getByRole("dialog", { name: "Workspaces" })
        .getByText("Morning check")
        .waitFor();
    },
  },
  {
    id: "tab-bar",
    sizes: DESKTOP,
    run: async (h) => {
      // The layout is the account's, so the change stays in this window.
      await h.page.route("**/ui-preferences", (route) =>
        route.request().method() === "GET"
          ? route.continue()
          : route.fulfill({ json: { preferences: {} } }),
      );
      await openSettings(h);
      await h.page
        .getByRole("group", { name: "Places", exact: true })
        .getByText("Layout", { exact: true })
        .first()
        .click();
      await h.page
        .getByRole("radiogroup", { name: "Tab bar", exact: true })
        .getByText("Top", { exact: true })
        .click();
      await h.openHost();
    },
  },
];
