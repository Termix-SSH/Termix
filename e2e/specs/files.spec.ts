import fs from "node:fs";
import { expect, test } from "playwright/test";
import { HOSTS, normal } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { onHost, REMOTE } from "../lib/target.ts";
import { inDialog, menuItem, openHost } from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });

const base = `~/${REMOTE.folder}/files`;

test("files are made, uploaded, edited, renamed, downloaded and deleted", async ({
  page,
}) => {
  await onHost(`rm -rf ${base}; mkdir -p ${base}`);
  await openHost(page, HOSTS.ssh, "Files");
  const item = (name: string) =>
    page.locator(`[data-file-path$="/${name}"]`).first();
  const grid = page.getByRole("grid", { name: "Files" });
  await item(REMOTE.folder).dblclick();
  await item("files").dblclick();
  await expect(
    page
      .getByRole("group", { name: "Path" })
      .getByText("files", { exact: true }),
  ).toBeVisible();
  await expect(item("files")).toHaveCount(0);
  await shot(page, "files", "empty-folder");

  await page.getByRole("button", { name: "New", exact: true }).click();
  await menuItem(page, "New folder").click();
  await expect(page.locator("input:focus")).toHaveValue("NewFolder");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("made here");
  await page.keyboard.press("Enter");
  await expect(item("made here")).toBeVisible();
  await expect.poll(() => onHost(`ls ${base}`)).toBe("made here");

  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles({
      name: "note.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("first line\n"),
    });
  await expect(item("note.txt")).toBeVisible();
  await expect.poll(() => onHost(`cat ${base}/note.txt`)).toBe("first line");
  await shot(page, "files", "folder");

  await item("note.txt").dblclick();
  const editor = page.locator(".cm-content").first();
  await expect(editor).toContainText("first line");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("changed line");
  await shot(page, "files", "editor");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => onHost(`cat ${base}/note.txt`)).toBe("changed line");

  await openHost(page, HOSTS.ssh, "Files");
  if (
    !(await item("note.txt")
      .isVisible()
      .catch(() => false))
  ) {
    await item(REMOTE.folder).dblclick();
    await item("files").dblclick();
  }
  await item("note.txt").click({ button: "right" });
  await shot(page, "files", "menu", { menu: true });
  await menuItem(page, /^Rename/).click();
  await expect(page.locator("input:focus")).toHaveValue("note.txt");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("renamed.txt");
  await page.keyboard.press("Enter");
  await expect(item("renamed.txt")).toBeVisible();
  await expect(item("note.txt")).toHaveCount(0);

  await item("renamed.txt").click({ button: "right" });
  const saved = page.waitForEvent("download");
  await menuItem(page, /^Download/).click();
  expect(fs.readFileSync(await (await saved).path(), "utf8").trim()).toBe(
    "changed line",
  );

  await item("renamed.txt").click({ button: "right" });
  await menuItem(page, /^Delete/).click();
  await shot(page, "files", "delete");
  await inDialog(page, /delete|trash/i)
    .last()
    .click();
  await expect(item("renamed.txt")).toHaveCount(0);
  await expect(grid).toBeVisible();
  await expect.poll(() => onHost(`ls ${base}`)).toBe("made here");
});
