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

/**
 * An entry of an open menu's More submenu. A phone taps: WebKit loses the
 * submenu to a pretended mouse there.
 */
async function inMore(h, name) {
  const press = h.phone ? "tap" : "click";
  await item(h, /^More$/)[press]();
  await item(h, name)[press]();
}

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

/** The menu of one host's row on the Hosts page. */
async function hostsRowMenu(h, name) {
  await h.morePage("Hosts");
  await h.page
    .getByRole("row", { name: new RegExp(name) })
    .getByRole("button")
    .last()
    .click();
  await wait(h, 300);
}

/** What the walk changes belongs to the account, so it stays in this window. */
const keepSettings = (h) =>
  h.page.route("**/*", (route) =>
    ["PUT", "PATCH", "DELETE"].includes(route.request().method())
      ? route.fulfill({ json: {} })
      : route.fallback(),
  );

/**
 * A plain right click pastes, Shift opens the menu. Sent as an event:
 * Firefox keeps a real Shift and right click for its own menu. Built by hand,
 * since Playwright's dispatchEvent drops the Shift key for this one.
 */
async function terminalMenu(h) {
  await h.page
    .locator(".xterm")
    .first()
    .evaluate((terminal) =>
      terminal.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          shiftKey: true,
          button: 2,
          clientX: 500,
          clientY: 300,
        }),
      ),
    );
}

async function terminal(h, host) {
  await h.openHost(host);
  await h.tool("Terminal");
  await h.page.locator(".xterm").first().waitFor();
  await wait(h, 1500);
  // A host not opened before asks about its key first.
  const trust = h.page.getByRole("button", { name: "Accept & continue" });
  if (await trust.count()) {
    await trust.click();
    await wait(h, 2000);
  }
}

/** Install updates or Restart host, with the host's answer made up here. */
async function upkeep(h, entry) {
  const update = (name, from, to) => ({ name, from, to });
  const security = [update("openssl", "3.5.1-1", "3.5.1-1+deb13u1")];
  await h.page.route("**/upkeep/check/*", (route) =>
    route.fulfill({
      json: {
        hostId: Number(route.request().url().split("/").pop()),
        problem: null,
        error: null,
        warning: null,
        manager: "apt",
        packages: [
          ...security,
          update("linux-image-amd64", "6.12.41-1", "6.12.43-1"),
          update("curl", "8.14.1-2", "8.14.1-3"),
        ],
        security,
        held: 1,
        kernel: true,
        self: false,
      },
    }),
  );
  await hostsRowMenu(h, "Testing");
  await inMore(h, entry);
  await h.page.getByRole("dialog").or(h.page.locator("main")).first().waitFor();
}

const RECORDING = [
  { version: 2, width: 80, height: 24 },
  [0.5, "o", "walk@web:~$ "],
  [2, "o", "systemctl restart nginx\r\n"],
  [4, "o", "walk@web:~$ "],
]
  .map((line) => JSON.stringify(line))
  .join("\n");

/** One recording with a note, made up here so the walk records nothing. */
async function recording(h) {
  const log = {
    id: 1,
    hostId: null,
    userId: null,
    username: "walker",
    target: "walk@web-server",
    startedAt: "2026-01-01T09:00:00.000Z",
    endedAt: "2026-01-01T09:00:05.000Z",
    duration: 5,
    protocol: "ssh",
    format: "asciicast",
    cutShort: null,
    sha256: null,
    hold: false,
    encrypted: false,
    sizeBytes: RECORDING.length,
  };
  const json = (body) => (route) => route.fulfill({ json: body });
  const at = (path) => new RegExp(`/plugin-api/session-recording/${path}`);
  await h.page.route(at("(\\?.*)?$"), json({ logs: [log], total: 1 }));
  await h.page.route(at("1$"), json({ log }));
  await h.page.route(
    at("1/index"),
    json({
      startMs: 0,
      durationMs: 5000,
      sizeBytes: RECORDING.length,
      points: [{ at: 0, offset: 0 }],
    }),
  );
  await h.page.route(at("1/content"), (route) =>
    route.fulfill({
      status: 206,
      headers: {
        "content-range": `bytes 0-${RECORDING.length - 1}/${RECORDING.length}`,
      },
      body: RECORDING,
    }),
  );
  await h.page.route(
    at("1/notes"),
    json({
      notes: [
        {
          id: 1,
          at: 2000,
          username: "walker",
          text: "Restarted the web server after the certificate change",
          mine: true,
        },
      ],
    }),
  );
  await h.morePage("Recordings");
  await h.page.getByText("walk@web-server").first().click();
  await wait(h, 1500);
}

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
      await inMore(h, "Check connection");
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
      await terminalMenu(h);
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
  {
    id: "install-updates",
    run: async (h) => {
      await upkeep(h, "Install updates");
      await h.page.getByText("openssl").first().waitFor();
    },
  },
  {
    id: "restart-host",
    run: (h) => upkeep(h, "Restart host"),
    wait: 1000,
  },
  {
    id: "microphone-setting",
    run: async (h) => {
      await hostsRowMenu(h, "S27 RDP fixture");
      await item(h, /^Edit/).click();
      await wait(h, 1200);
      await h.page.getByRole("tab", { name: "Remote desktop" }).click();
      await wait(h);
      const row = h.page.getByText("Microphone", { exact: true }).first();
      await row.scrollIntoViewIfNeeded();
    },
  },
  {
    id: "command-box",
    sizes: DESKTOP,
    run: async (h) => {
      await terminal(h);
      await terminalMenu(h);
      await item(h, "Command box").click();
    },
  },
  {
    id: "terminal-times",
    run: async (h) => {
      await terminal(h, "Careful");
      await h.page.keyboard.type("ls");
      await h.page.keyboard.press("Enter");
    },
    wait: 1500,
  },
  {
    id: "careful-delete",
    run: async (h) => {
      await hostsRowMenu(h, "Careful");
      await item(h, /^Delete/).click();
      await h.page
        .getByRole("dialog")
        .or(h.page.getByRole("alertdialog"))
        .waitFor();
    },
  },
  {
    id: "login-prompt",
    run: async (h) => {
      await h.openHost("No password");
      await h.page.getByRole("dialog").first().waitFor({ timeout: 20_000 });
    },
  },
  {
    id: "asks-for-password",
    run: async (h) => {
      await h.morePage("Credentials");
      await h.page.getByText("Asks for the password").first().click();
    },
  },
  {
    id: "files-thumbnails",
    sizes: DESKTOP,
    run: async (h) => {
      await keepSettings(h);
      await files(h);
      await h.page
        .locator("main")
        .getByRole("button", { name: "More actions", exact: true })
        .first()
        .click();
      await h.page.getByRole("menuitemradio", { name: "Grid" }).click();
      await h.page.locator('[data-file-path$="photo.png"] img').waitFor();
    },
  },
  {
    id: "certificate-warning",
    run: async (h) => {
      const day = 24 * 60 * 60 * 1000;
      await h.page.route("**/plugin-api/web-endpoint/certificates/*", (route) =>
        route.fulfill({
          json: {
            certificates: [
              {
                endpointId: "router",
                validFrom: Date.now() - 360 * day,
                validTo: Date.now() + 3 * day,
              },
            ],
          },
        }),
      );
      await h.openHost();
      await h.tool("Overview");
      await h.page.getByText("Router").last().scrollIntoViewIfNeeded();
    },
  },
  {
    id: "sign-in-message",
    // Signed out, so the page wears the device's look, not the account's.
    signedOut: true,
    run: async (h) => {
      await h.page.route("**/users/sign-in-message", (route) =>
        route.fulfill({
          json: {
            message:
              "Only for the IT team. Every session on these servers is recorded.\nAsk the help desk for access.",
          },
        }),
      );
      await h.page.context().clearCookies();
      await h.page.reload();
      await h.page.locator("input[type=password]").waitFor();
    },
  },
  {
    id: "recording-notes",
    run: async (h) => {
      await recording(h);
      await h.page
        .getByRole("button", { name: /^Notes/ })
        .first()
        .click();
    },
  },
  {
    id: "profile-picture",
    run: async (h) => {
      const dot = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNgqJ8AAAHkAUGfgL05AAAAAElFTkSuQmCC",
        "base64",
      );
      await h.page.route("**/users/pictures", async (route) => {
        const json = await (await route.fetch()).json();
        json.pictures = { [json.userId]: "walk" };
        json.shown = true;
        await route.fulfill({ json });
      });
      await h.page.route("**/users/*/picture*", (route) =>
        route.fulfill({ contentType: "image/png", body: dot }),
      );
      await h.page.reload();
      await openSettings(h);
    },
  },
  {
    id: "hosts-import-app",
    run: async (h) => {
      await h.morePage("Hosts");
      await pageMore(h).click();
      await item(h, /^Import from SSH config/).click();
      await h.page
        .locator("input[type=file]")
        .first()
        .waitFor({ state: "attached" });
    },
  },
  {
    id: "hosts-import-preview",
    run: async (h) => {
      await h.morePage("Hosts");
      await pageMore(h).click();
      await item(h, /^Import from SSH config/).click();
      await h.page
        .locator("input[type=file]")
        .first()
        .setInputFiles({
          name: "config",
          mimeType: "text/plain",
          buffer: Buffer.from(
            "Host web-server-with-a-rather-long-name\n  HostName 192.0.2.10\n  User deploy\n  ForwardAgent yes\n  ProxyCommand nc %h %p\n\nHost db\n  HostName 192.0.2.11\n",
          ),
        });
      await h.page.getByText("192.0.2.10").first().waitFor();
    },
  },
];
