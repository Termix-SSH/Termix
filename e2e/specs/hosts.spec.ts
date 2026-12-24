import { expect, test } from "playwright/test";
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
