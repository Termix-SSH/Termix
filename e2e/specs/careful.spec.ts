import { expect, test, type Page } from "playwright/test";
import { Api } from "../lib/api.ts";
import { FOLDER, HOSTS, normal, target } from "../lib/env.ts";
import { hostKeys } from "../lib/seed.ts";
import { stateFile } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { onHost, REMOTE } from "../lib/target.ts";
import { menuItem, openHost } from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });
// Both tests use the marked host, which goes at the end.
test.describe.configure({ mode: "serial" });

const NAME = "Careful box";
const CONTAINER = "termix-e2e-careful";
let api: Api;
let hostId = 0;

test.beforeAll(async () => {
  api = await Api.login(normal);
  const host = await api.call<{ id: number }>("POST", "/host/db/host", {
    name: NAME,
    ip: target.host,
    port: target.port,
    username: target.user,
    authType: "password",
    password: target.password,
    enableTerminal: true,
    enableDocker: true,
    careful: true,
  });
  hostId = host.id;
  await api.call("PUT", `/plugins/docker/settings/host/${hostId}`, {
    enableDocker: true,
  });
  await api.call("POST", "/host/known-hosts/import/apply", {
    content: await hostKeys(),
  });
});
test.afterAll(async () => {
  await onHost(`docker rm -f ${CONTAINER} >/dev/null 2>&1; true`);
  if (hostId) await api.call("DELETE", `/host/db/host/${hostId}`);
});

const question = (page: Page) => page.getByRole("alertdialog");

test("stopping a container on a marked host asks once", async ({ page }) => {
  await onHost(
    `docker rm -f ${CONTAINER} >/dev/null 2>&1; docker run -d --name ${CONTAINER} ${REMOTE.image}`,
  );
  const state = () =>
    onHost(`docker inspect -f '{{.State.Status}}' ${CONTAINER} 2>&1`);
  await openHost(page, NAME, "Docker");
  await expect(page.locator("aside [data-careful]").first()).toBeVisible();
  await expect(page.locator("main [data-careful]").first()).toBeVisible();
  const row = page.getByRole("row", { name: new RegExp(CONTAINER) });
  const stop = row.getByRole("button", { name: "Stop", exact: true });
  await stop.click();
  await expect(question(page)).toContainText(NAME);
  await shot(page, "careful", "container-stop");
  await question(page).getByRole("button", { name: "Cancel" }).click();
  await expect(question(page)).toHaveCount(0);
  expect(await state()).toBe("running");

  await stop.click();
  await question(page)
    .getByRole("button", { name: "Stop", exact: true })
    .click();
  await expect(row).toContainText("Exited", { timeout: 40_000 });
  await expect(question(page)).toHaveCount(0);
  expect(await state()).toBe("exited");
});

test("typing to many terminals asks once when one is marked", async ({
  page,
}) => {
  const file = `~/${REMOTE.folder}/careful`;
  await onHost(`mkdir -p ~/${REMOTE.folder} && : > ${file}`);
  await openHost(page, NAME, "Terminal");
  await expect(page.getByText(`${NAME} connected`)).toBeVisible();
  const sidebar = page.locator("aside");
  await sidebar.getByText(FOLDER, { exact: true }).first().click();
  await sidebar.getByText(HOSTS.ssh, { exact: true }).first().click();
  await page
    .getByRole("tab", { name: "Terminal", exact: true })
    .first()
    .click();
  await expect(page.getByText(`${HOSTS.ssh} connected`)).toBeVisible();

  await page
    .locator(".xterm-screen:visible")
    .click({ button: "right", modifiers: ["Shift"] });
  await menuItem(page, "Tools").click();
  await menuItem(page, "Broadcast input").click();
  await expect(question(page)).toHaveCount(0);
  // With nobody to reach yet, the list of terminals is open right away.
  await page.getByRole("button", { name: "All open" }).click();
  await expect(question(page)).toContainText(NAME);
  await shot(page, "careful", "many-terminals");
  await question(page).getByRole("button", { name: "Type to all" }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^2 terminals/ }),
  ).toBeVisible();

  await page.keyboard.press("Escape");
  await page
    .getByRole("textbox", { name: "Terminal input" })
    .locator("visible=true")
    .focus();
  await page.keyboard.type(`echo both >> ${file}\n`);
  await expect.poll(() => onHost(`cat ${file}`)).toBe("both\nboth");
});
