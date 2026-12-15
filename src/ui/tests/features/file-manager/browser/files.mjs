// TERMIX_FILES_ROOT points to a disposable folder with docs/, big/ (50,000
// files), and the named files below. Each run uses its own writable folder.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

const root = process.env.TERMIX_FILES_ROOT;
assert.ok(root?.startsWith("/") && root !== "/");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  const page = await browser.newPage({
    storageState: process.env.TERMIX_BROWSER_STATE,
    viewport: { width: Number(process.env.TERMIX_WIDTH || 1440), height: 900 },
    acceptDownloads: true,
  });
  page.setDefaultTimeout(15000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const entry = async (path) =>
    page.locator(
      "[data-file-path=" +
        (await page.evaluate((p) => CSS.escape(p), path)) +
        "]",
    );
  await page.goto(process.env.TERMIX_BROWSER_URL || "http://localhost:5173");
  const host = page
    .locator('[data-host-id="' + Number(process.env.TERMIX_HOST_ID) + '"]')
    .first();
  await page
    .getByText("All hosts", { exact: true })
    .first()
    .waitFor({ timeout: 45000 });
  if (!(await host.isVisible()) && process.env.TERMIX_HOST_FOLDER)
    await page
      .getByText(process.env.TERMIX_HOST_FOLDER, { exact: true })
      .first()
      .click();
  await host.click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Files", exact: true })
    .first()
    .click();
  await (await entry(root)).dblclick();
  const names = [
    "a file.txt",
    'it\'s "quoted".txt',
    "héllo wörld ünïcode 日本.txt",
    "new\nline.txt",
    "-leading-dash.txt",
  ];
  for (const name of names) await (await entry(root + "/" + name)).waitFor();
  const search = page.getByPlaceholder("Search files...");
  await search.fill("readme");
  await (await entry(root + "/readme.md")).waitFor();
  assert.equal(await (await entry(root + "/data.json")).count(), 0);
  await search.fill("");
  const docs = await entry(root + "/docs");
  await docs.dblclick();
  await (await entry(root + "/docs/sub folder")).waitFor();
  await button("Back").click();
  await docs.waitFor();
  await button("Forward").click();
  await (await entry(root + "/docs/sub folder")).waitFor();
  await button("Up").click();
  await docs.waitFor();

  async function create(kind, name) {
    const label = "New " + kind;
    if (await button(label).isVisible()) await button(label).click();
    else {
      await button("New").click();
      await page.getByRole("menuitem", { name: label }).click();
    }
    const input = page.getByPlaceholder(kind + " Name", { exact: true });
    await input.fill(name);
    const refreshed = page.waitForResponse(
      (r) => new URL(r.url()).pathname.endsWith("/listFiles") && r.ok(),
    );
    await input.press("Enter");
    await (await refreshed).finished();
  }
  const folder = root + "/walk-" + randomUUID();
  await create("Folder", folder.slice(folder.lastIndexOf("/") + 1));
  await (await entry(folder)).dblclick();
  await page
    .getByRole("button", { name: folder.split("/").at(-1), exact: true })
    .first()
    .waitFor({ timeout: 45000 });
  await create("File", "before.txt");
  const before = await entry(folder + "/before.txt");
  await before.click();
  await page.keyboard.press("F2");
  const rename = before.locator("input");
  await rename.fill("after.txt");
  await rename.press("Enter");
  await (await entry(folder + "/after.txt")).waitFor();

  await page
    .locator('input[type="file"][multiple]')
    .first()
    .setInputFiles({
      name: "uploaded.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Files browser check"),
    });
  const uploaded = await entry(folder + "/uploaded.txt");
  await uploaded.click();
  const downloadEvent = page.waitForEvent("download");
  await page.keyboard.press("Control+d");
  const download = await downloadEvent;
  assert.equal(download.suggestedFilename(), "uploaded.txt");
  const chunks = [];
  for await (const chunk of await download.createReadStream())
    chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString(), "Files browser check");

  await button("Up").click();
  await (await entry(root + "/big")).dblclick();
  const first = page
    .locator("[data-file-path]")
    .filter({ visible: true })
    .first();
  await first.waitFor();
  await page.waitForFunction(
    (path) =>
      [...document.querySelectorAll("[data-file-path]")].some((el) =>
        el.dataset.filePath.startsWith(path + "/big/"),
      ),
    root,
    { timeout: 60000 },
  );
  const lastBefore = await page
    .locator("[data-file-path]")
    .last()
    .getAttribute("data-file-path");
  await page
    .locator("[data-file-path]")
    .last()
    .evaluate((el) => {
      let parent = el.parentElement;
      while (parent && parent.scrollHeight <= parent.clientHeight)
        parent = parent.parentElement;
      assertScroll(parent);
      function assertScroll(scroller) {
        if (!scroller) throw new Error("Missing file scroller");
        scroller.scrollTop = scroller.scrollHeight;
      }
    });
  await page.waitForFunction(
    (before) =>
      [...document.querySelectorAll("[data-file-path]")].at(-1)?.dataset
        .filePath !== before,
    lastBefore,
  );
  assert.ok((await page.locator("[data-file-path]").count()) < 1000);
  console.log("Files browser checks passed");
} finally {
  await browser.close();
}
