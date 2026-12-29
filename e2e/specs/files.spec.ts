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

/** One page with a line of text and a link over it. */
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Annots[6 0 R]/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 50>>stream
BT /F1 18 Tf 20 150 Td (Hello from Termix) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
6 0 obj<</Type/Annot/Subtype/Link/Rect[20 140 200 170]/A<</S/URI/URI(https://example.com/)>>>>endobj
trailer<</Root 1 0 R>>
%%EOF
`;

test("a PDF keeps its text and links on the page", async ({ page }) => {
  const folder = `~/${REMOTE.folder}/pdf`;
  await onHost(`rm -rf ${folder}; mkdir -p ${folder}`);
  await openHost(page, HOSTS.ssh, "Files");
  const item = (name: string) =>
    page.locator(`[data-file-path$="/${name}"]`).first();
  await item(REMOTE.folder).dblclick();
  await item("pdf").dblclick();
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles({
      name: "page.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(PDF),
    });
  await item("page.pdf").dblclick();

  const sheet = page.locator(".react-pdf__Page canvas");
  const text = page
    .locator(".react-pdf__Page__textContent")
    .getByText("Hello from Termix");
  const link = page.locator(".react-pdf__Page__annotations a");
  await expect(text).toBeVisible();
  await expect(link).toHaveAttribute("target", "_blank");
  const area = (await sheet.boundingBox())!;
  for (const layer of [text, link]) {
    const box = (await layer.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(area.y + area.height);
  }
});
