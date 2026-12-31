import { expect, test } from "playwright/test";
import { HOSTS, normal } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { onHost, REMOTE } from "../lib/target.ts";
import { inDialog, menuItem, openHost } from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });

const state = () =>
  onHost(`docker inspect -f '{{.State.Status}}' ${REMOTE.container} 2>&1`);

test("a container is made, read, stopped, started and removed", async ({
  page,
}) => {
  await onHost(`docker rm -f ${REMOTE.container} >/dev/null 2>&1; true`);
  await openHost(page, HOSTS.ssh, "Docker");
  await expect(page.getByRole("table", { name: "Containers" })).toBeVisible();
  await shot(page, "docker", "containers");
  await page.getByRole("button", { name: "New container" }).click();
  await page
    .getByRole("textbox", { name: "Image", exact: true })
    .fill(REMOTE.image);
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .first()
    .fill(REMOTE.container);
  await shot(page, "docker", "new-container");
  await page.getByRole("button", { name: "Create and start" }).click();

  const row = page.getByRole("row", { name: new RegExp(REMOTE.container) });
  await expect(row).toContainText("Running", { timeout: 90_000 });
  expect(await state()).toBe("running");

  await row.getByRole("button", { name: "Logs" }).click();
  await expect(page.getByText(/start worker process/).first()).toBeVisible();
  await shot(page, "docker", "logs");

  await openHost(page, HOSTS.ssh, "Docker");
  await row.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(row).toContainText("Exited", { timeout: 40_000 });
  expect(await state()).toBe("exited");
  await row.getByRole("button", { name: "Start", exact: true }).click();
  await expect(row).toContainText("Running", { timeout: 40_000 });
  expect(await state()).toBe("running");

  await row.getByRole("button", { name: "More actions" }).click();
  await shot(page, "docker", "menu", { menu: true });
  await menuItem(page, /^Remove/).click();
  await shot(page, "docker", "remove");
  await inDialog(page, /^Remove/).click();
  await expect(row).toHaveCount(0, { timeout: 40_000 });
  expect(await state()).toMatch(/no such/i);
});
