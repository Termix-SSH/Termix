/**
 * The screens scripts/ui-walk.mjs opens. Each run() starts on the dashboard
 * with the helpers from ui-walk.mjs (find, morePage, openHost, tool, click,
 * button, settings). sizes limits a screen to some sizes.
 */

const SETTINGS_PLACES = [
  "Account",
  "Look",
  "Layout",
  "Host list",
  "Terminal",
  "Files",
  "Host metrics",
  "Shortcuts",
  "Alerts for me",
  "Sync",
  "Users and roles",
  "Login",
  "Alerts and email",
  "Security",
  "Connections",
  "Updates",
  "Plugins",
  "Data",
  "Usage stats",
  "About and diagnostics",
];

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");

export async function openSettings(h) {
  if (h.phone) {
    // A phone opens Settings from the account menu.
    await h.page
      .locator("header")
      .getByRole("button", { name: /^Account menu/ })
      .last()
      .click();
    await h.page
      .getByRole("menuitem", { name: "Settings", exact: true })
      .click();
  } else
    await h.page
      .locator("aside")
      .getByRole("button", { name: "Settings", exact: true })
      .first()
      .click();
  await h.page.waitForTimeout(1200);
}

export async function hostMenu(h) {
  await h.openHost();
  // On a phone the open host covers the sidebar, where the host row menu is.
  await h.sidebar();
  await h.page.getByRole("button", { name: "Host menu" }).first().click();
  await h.page.waitForTimeout(300);
}

export const SCREENS = [
  {
    id: "dashboard",
    run: async (h) => {
      if (h.phone) await h.morePage("Dashboard");
      await h.page
        .getByRole("button", { name: "Edit", exact: true })
        .first()
        .waitFor();
    },
  },
  {
    id: "dashboard-edit",
    run: async (h) => {
      if (h.phone) await h.morePage("Dashboard");
      await h.page
        .getByRole("button", { name: "Edit", exact: true })
        .first()
        .click();
    },
  },
  {
    id: "all-hosts",
    run: (h) => h.morePage("Hosts"),
  },
  { id: "tunnels", run: (h) => h.morePage("Tunnels") },
  { id: "snippets", run: (h) => h.morePage("Snippets") },
  { id: "credentials", run: (h) => h.morePage("Credentials") },
  { id: "connections", run: (h) => h.morePage("Connections") },
  { id: "quick-connect", run: (h) => h.morePage("Quick connect") },
  { id: "macros", run: (h) => h.morePage("Macros") },
  { id: "sftp", run: (h) => h.morePage("SFTP") },
  { id: "history", run: (h) => h.morePage("History") },
  {
    id: "more-pages-menu",
    run: async (h) => {
      await h.sidebar();
      await h.moreMenu();
    },
  },
  {
    id: "add-menu",
    run: async (h) => {
      await h.sidebar();
      await h.page
        .locator("aside")
        .getByRole("button", { name: /add host|new host/i })
        .first()
        .click();
    },
  },
  {
    id: "add-host",
    run: async (h) => {
      await h.sidebar();
      await h.page
        .locator("aside")
        .getByRole("button", { name: /add host|new host/i })
        .first()
        .click();
      await h.page.waitForTimeout(1200);
    },
  },
  {
    id: "bell-menu",
    run: async (h) => {
      await h.sidebar();
      await h.page
        .locator(h.phone ? "header" : "aside")
        .getByRole("button", { name: /alerts/i })
        .first()
        .click();
    },
  },
  {
    id: "alerts",
    run: async (h) => {
      await h.sidebar();
      await h.page
        .locator(h.phone ? "header" : "aside")
        .getByRole("button", { name: /alerts/i })
        .first()
        .click();
      await h.page.waitForTimeout(300);
      await h.button("Open alerts");
    },
  },
  {
    id: "account-menu",
    run: async (h) => {
      await h.sidebar();
      await h.page
        .locator(h.phone ? "header" : "aside")
        .getByRole("button", { name: /^Account menu/ })
        .last()
        .click();
    },
  },
  ...SETTINGS_PLACES.map((place) => ({
    id: `settings-${slug(place)}`,
    run: async (h) => {
      await openSettings(h);
      await h.page
        .getByRole("group", { name: "Places", exact: true })
        .getByText(place, { exact: true })
        .first()
        .click();
      await h.page.waitForTimeout(800);
    },
  })),
  {
    id: "host-overview",
    run: async (h) => {
      await h.openHost();
      await h.tool("Overview");
    },
  },
  {
    id: "host-terminal",
    run: async (h) => {
      await h.openHost();
      await h.tool("Terminal");
    },
    wait: 2500,
  },
  {
    id: "host-files",
    run: async (h) => {
      await h.openHost();
      await h.tool("Files");
    },
    wait: 2500,
  },
  {
    id: "host-docker",
    run: async (h) => {
      await h.openHost();
      await h.tool("Docker");
    },
    wait: 2500,
  },
  {
    id: "host-stats",
    run: async (h) => {
      await h.openHost();
      await h.tool("Host metrics");
    },
    wait: 2500,
  },
  {
    id: "host-tunnels",
    run: async (h) => {
      await h.openHost();
      await h.tool("Tunnels");
    },
  },
  {
    id: "host-more-tools",
    run: async (h) => {
      await h.openHost();
      await h.page.getByRole("button", { name: "More tools" }).first().click();
    },
  },
  { id: "host-menu", run: hostMenu },
  {
    id: "host-edit",
    run: async (h) => {
      await hostMenu(h);
      await h.page.getByRole("menuitem", { name: /^Edit/ }).first().click();
      await h.page.waitForTimeout(1200);
    },
  },
  {
    id: "remote-desktop",
    run: async (h) => {
      await h.openHost("S27 RDP fixture");
      await h.tool("RDP");
    },
    wait: 3000,
  },
];
