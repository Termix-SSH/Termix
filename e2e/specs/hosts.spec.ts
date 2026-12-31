import { expect, test, type BrowserContext, type Page } from "playwright/test";
import { Api } from "../lib/api.ts";
import { fresh, target } from "../lib/env.ts";
import { renew } from "../lib/seed.ts";
import { signIn } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { hostRow, inDialog, menuItem, openPage } from "../lib/ui.ts";

test("a host is added, connected, edited, deleted and brought back", async ({
  page,
}) => {
  if (test.info().retry) await renew(fresh);
  await signIn(page, fresh);
  await page
    .locator("aside")
    .getByRole("button", { name: "Add host", exact: true })
    .first()
    .click();
  const field = (name: string) =>
    page.getByRole("textbox", { name, exact: true });
  await expect(field("IP or hostname")).toBeVisible();
  await shot(page, "hosts", "add-empty");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await shot(page, "hosts", "add-missing-address");
  await field("IP or hostname").fill(target.host);
  await field("Friendly name").fill("E2E added");
  await page
    .getByRole("spinbutton", { name: "Port", exact: true })
    .fill(String(target.port));
  await field("Username").fill(target.user);
  await field("Password").fill(target.password);
  await page.getByRole("button", { name: "Save and connect" }).click();

  // Nobody checked this host's key for this account yet.
  const accept = inDialog(page, /accept/i).first();
  await expect(accept).toBeVisible();
  await shot(page, "hosts", "new-key");
  await accept.click();
  await expect(page.locator(".xterm").first()).toBeVisible();
  await expect(page.locator("[role=dialog]")).toHaveCount(0);

  await openPage(page, "Hosts");
  await shot(page, "hosts", "list");
  const more = (name: string) =>
    hostRow(page, name).getByRole("button", { name: "More actions" });
  await more("E2E added").click();
  await shot(page, "hosts", "row-menu", { menu: true });
  await menuItem(page, "Edit").click();
  await expect(field("Friendly name")).toHaveValue("E2E added");
  await shot(page, "hosts", "edit");
  await field("Friendly name").fill("E2E renamed");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await openPage(page, "Hosts");
  await expect(hostRow(page, "E2E renamed")).toBeVisible();
  await expect(hostRow(page, "E2E added")).toHaveCount(0);
  await more("E2E renamed").click();
  await menuItem(page, /^Delete/).click();
  await shot(page, "hosts", "delete");
  await inDialog(page, /^(Delete|Move to trash)/).click();
  await expect(hostRow(page, "E2E renamed")).toHaveCount(0);

  // The sidebar has a More button of its own.
  await page
    .getByRole("main")
    .getByRole("button", { name: "More", exact: true })
    .click();
  await menuItem(page, "Trash").click();
  const gone = page.getByRole("row", { name: /E2E renamed/ });
  await expect(gone).toBeVisible();
  await shot(page, "hosts", "trash");
  await gone.getByRole("button", { name: "More actions" }).click();
  await menuItem(page, "Restore").click();
  await expect(gone).toHaveCount(0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(hostRow(page, "E2E renamed")).toBeVisible();
});

test("a host saved as a template starts a new host with the same setup", async ({
  page,
}) => {
  type Saved = Record<string, unknown> & { id: number; name: string };
  if (test.info().retry) await renew(fresh);
  const api = await Api.login(fresh);
  const base = { ip: target.host, authType: "password", password: "e2e" };
  const jump = await api.call<Saved>("POST", "/host/db/host", {
    ...base,
    name: "E2E way in",
    port: 22,
    username: "jump",
  });
  const source = await api.call<Saved>("POST", "/host/db/host", {
    ...base,
    name: "E2E source",
    port: 2222,
    username: "deploy",
    folder: "E2E made",
    tags: ["e2e"],
    notes: "From the template",
    jumpHosts: [{ hostId: jump.id }],
    portKnockSequence: [{ port: 7000, protocol: "udp", delay: 50 }],
    sshOptions: { keepaliveInterval: 15, agentForwarding: true },
    customFields: [{ name: "Rack", value: "4" }],
    statusCheckEnabled: false,
  });
  await api.call("PUT", `/plugins/docker/settings/host/${source.id}`, {
    enableDocker: true,
  });

  await signIn(page, fresh);
  await openPage(page, "Hosts");
  await hostRow(page, "E2E source")
    .getByRole("button", { name: "More actions" })
    .click();
  await menuItem(page, "Save as template").click();
  const name = page.getByRole("dialog").getByRole("textbox");
  await expect(name).toHaveValue("E2E source");
  await name.fill("E2E web server");
  await shot(page, "hosts", "save-template");
  await inDialog(page, "Save").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page
    .locator("aside")
    .getByRole("button", { name: "Add host", exact: true })
    .first()
    .click();
  const field = (label: string) =>
    page.getByRole("textbox", { name: label, exact: true });
  await field("IP or hostname").fill("e2e-copy.invalid");
  await field("Friendly name").fill("E2E copy");
  const startFrom = page.getByRole("button", { name: "Start from" });
  await startFrom.click();
  await page.getByRole("menuitemradio", { name: "E2E web server" }).click();
  await expect(field("Username")).toHaveValue("deploy");
  await expect(field("IP or hostname")).toHaveValue("e2e-copy.invalid");
  await shot(page, "hosts", "start-from-template");
  await startFrom.click();
  await expect(menuItem(page, "Rename template")).toBeVisible();
  await shot(page, "hosts", "start-from-menu", { menu: true });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await openPage(page, "Hosts");
  await expect(hostRow(page, "E2E copy")).toBeVisible();
  const setup = async (called: string) => {
    const all = await api.call<Saved[]>("GET", "/host/db/host");
    const {
      id: _id,
      syncId: _syncId,
      name: _name,
      ip: _ip,
      // The password is asked for, never copied.
      hasPassword,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...rest
    } = all.find((host) => host.name === called) as Saved;
    // The form also stores each protocol that is off, and empty agent fields.
    const own = rest.defaultOverrides as Record<string, string[]>;
    delete own["remote-desktop"];
    delete own["file-manager"];
    const filled = JSON.stringify(rest, (_key, value) => value ?? undefined);
    return { rest: JSON.parse(filled), hasPassword };
  };
  const [was, now] = [await setup("E2E source"), await setup("E2E copy")];
  expect(now.rest).toEqual(was.rest);
  expect([was.hasPassword, now.hasPassword]).toEqual([true, false]);
});

test.describe("the sidebar", () => {
  const parents = ["E2E first floor", "E2E second floor", "E2E third floor"];
  // The server limits sign ins per address, so these share one.
  let saved: Awaited<ReturnType<BrowserContext["storageState"]>> | undefined;

  test.beforeAll(async () => {
    if (test.info().retry) await renew(fresh);
    const api = await Api.login(fresh);
    for (const host of [
      { name: "E2E deep", folder: [...parents, "Rack 9"].join(" / ") },
      { name: "kb" },
    ])
      await api.call("POST", "/host/db/host", {
        ip: target.host,
        port: 22,
        username: "e2e",
        authType: "password",
        password: "e2e",
        ...host,
      });
  });

  async function open(page: Page) {
    if (!saved) {
      await signIn(page, fresh);
      saved = await page.context().storageState();
      return;
    }
    await page.context().addCookies(saved.cookies);
    await page.addInitScript((items) => {
      for (const { name, value } of items) localStorage.setItem(name, value);
    }, saved.origins[0].localStorage);
    await page.goto("/");
    await expect(page.locator("aside").first()).toBeVisible({
      timeout: 60_000,
    });
  }

  test("a deep folder keeps its own name", async ({ page }) => {
    await open(page);
    const tree = page.locator("aside");
    for (const name of parents)
      await tree.getByText(name, { exact: true }).click();

    const leaf = tree.getByText("Rack 9", { exact: true });
    await expect(leaf).toBeVisible();
    // The path before it is what gets cut off.
    const clipped = await leaf.evaluate(
      (name) =>
        name.getBoundingClientRect().right >
        (name.parentElement as HTMLElement).getBoundingClientRect().right + 1,
    );
    expect(clipped).toBe(false);
  });

  test("closing a host's menu puts the keyboard back on its row", async ({
    page,
  }) => {
    await open(page);
    const row = page.getByRole("treeitem", { name: /^kb(,|$)/ });
    await row.focus();
    await page.keyboard.press("Shift+F10");
    await expect(page.locator("[role=menu]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("[role=menu]")).toHaveCount(0);
    await expect(row).toBeFocused();
  });

  test.describe("on a phone", () => {
    test.use({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });

    test("a host row keeps its buttons together at the end", async ({
      page,
    }) => {
      await open(page);
      const row = page.getByRole("treeitem", { name: /^kb(,|$)/ });
      const arrow = await row
        .getByRole("button", { name: "Expand actions" })
        .boundingBox();
      const menu = await row.getByTestId("host-menu-button").boundingBox();
      expect(menu!.x - (arrow!.x + arrow!.width)).toBeLessThan(8);
    });
  });
});
