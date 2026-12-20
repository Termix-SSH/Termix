// TERMIX_FILES_ROOT points to a disposable folder with docs/, big/ (50,000
// files), and the named files below. Each run uses its own writable folder.
// TERMIX_EXEC (like "docker exec s24-sshd") runs commands on the host to check
// results. TERMIX_RESTART (a shell command) drops the link to check reconnect.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  page.setDefaultTimeout(15000);
  const button = (name) =>
    page
      .locator('[data-layout="table"]')
      .getByRole("button", { name, exact: true });
  const exec = process.env.TERMIX_EXEC?.split(" ");
  const onServer = (...args) =>
    execFileSync(exec[0], [...exec.slice(1), ...args], { encoding: "utf8" });
  const exists = (path) => {
    try {
      onServer("test", "-e", path);
      return true;
    } catch {
      return false;
    }
  };
  const gone = (path) =>
    page.waitForFunction(
      (p) => !document.querySelector(`[data-file-path="${CSS.escape(p)}"]`),
      path,
    );
  const menuItem = (label) =>
    page.getByRole("menuitem", { name: new RegExp("^" + label) }).first();
  const entry = async (path) =>
    page.locator(
      "[data-file-path=" +
        (await page.evaluate((p) => CSS.escape(p), path)) +
        "]",
    );
  const host = page
    .locator('[data-host-id="' + Number(process.env.TERMIX_HOST_ID) + '"]')
    .first();
  // The phone shell has no host menu, so open Files wide and then resize.
  async function openFiles() {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page
      .getByText("All hosts", { exact: true })
      .first()
      .waitFor({ timeout: 45000 });
    await host.waitFor({ timeout: 3000 }).catch(() => {});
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
    await page.setViewportSize({
      width: Number(process.env.TERMIX_WIDTH || 1440),
      height: Number(process.env.TERMIX_HEIGHT || 900),
    });
  }
  await page.goto(process.env.TERMIX_BROWSER_URL || "http://localhost:5173");
  await openFiles();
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

  // Right click on empty space offers the create items.
  const lastBox = await page
    .locator("[data-file-path]")
    .filter({ visible: true })
    .last()
    .boundingBox();
  await page.mouse.click(
    lastBox.x + lastBox.width / 2,
    lastBox.y + lastBox.height + 120,
    { button: "right" },
  );
  for (const label of ["New File", "New Folder", "Upload File"])
    await menuItem(label).waitFor();
  await page.keyboard.press("Escape");

  // Copy, paste, a name clash, cut and delete.
  const sub = folder + "/sub";
  await create("Folder", "sub");
  await (await entry(folder + "/after.txt")).click();
  await page.keyboard.press("Control+c");
  await (await entry(sub)).dblclick();
  await page
    .getByRole("button", { name: "sub", exact: true })
    .first()
    .waitFor();
  await page.keyboard.press("Control+v");
  await (await entry(sub + "/after.txt")).waitFor();
  await page.keyboard.press("Control+v");
  await page.getByRole("button", { name: "Keep both", exact: true }).click();
  await page.waitForFunction(
    (dir) =>
      [...document.querySelectorAll("[data-file-path]")].filter((el) =>
        el.dataset.filePath.startsWith(dir + "/after"),
      ).length === 2,
    sub,
  );
  await button("Up").click();
  await (await entry(folder + "/uploaded.txt")).click();
  await page.keyboard.press("Control+x");
  await (await entry(sub)).dblclick();
  await (await entry(sub + "/after.txt")).waitFor();
  await page.keyboard.press("Control+v");
  await (await entry(sub + "/uploaded.txt")).waitFor();
  if (exec) assert.equal(exists(folder + "/uploaded.txt"), false);
  await (await entry(sub + "/after.txt")).click();
  const trashConfirm = page.getByRole("button", {
    name: "Move to Trash",
    exact: true,
  });
  await page.keyboard.press("Delete");
  await Promise.race([trashConfirm.waitFor(), gone(sub + "/after.txt")]);
  if (await trashConfirm.isVisible()) await trashConfirm.click();
  await gone(sub + "/after.txt");
  if (exec) assert.equal(exists(sub + "/after.txt"), false);

  // Open in the editor tab, change it and save.
  await (await entry(sub + "/uploaded.txt")).dblclick();
  const editor = page.locator(".cm-content").first();
  await editor.waitFor();
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" edited");
  const saved = page.waitForResponse(
    (r) => new URL(r.url()).pathname.endsWith("/writeFile") && r.ok(),
  );
  await page.keyboard.press("Control+s");
  await saved;
  if (exec)
    assert.equal(
      onServer("cat", sub + "/uploaded.txt"),
      "Files browser check edited",
    );

  // A pin stays after a reload and opens its folder.
  await page.getByRole("tab", { name: "Files" }).first().click();
  await (await entry(sub + "/uploaded.txt")).click({ button: "right" });
  await menuItem("Pin file").click();
  await page.reload();
  const restoredFiles = page.getByRole("tab", { name: "Files", exact: true });
  await restoredFiles
    .first()
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  if (await restoredFiles.first().isVisible())
    await restoredFiles.first().click();
  else await openFiles();
  const pin = page
    .locator(`button[title="${sub}/uploaded.txt"]`)
    .filter({ visible: true })
    .first();
  // On a phone the places close after each move.
  const showPlaces = async () => {
    await pin.waitFor({ timeout: 5000 }).catch(() => {});
    if (!(await pin.isVisible())) await button("Toggle Sidebar").click();
  };
  await showPlaces();
  await pin.click({ button: "right" });
  await menuItem("Open parent folder").click();
  await (await entry(sub + "/uploaded.txt")).waitFor();
  // It is in Recent too, since the editor opened it.
  const listed = page.locator(`button[title="${sub}/uploaded.txt"]`);
  await showPlaces();
  const pinCount = await listed.count();
  await pin.click({ button: "right" });
  await menuItem("Unpin file").click();
  await page.waitForFunction(
    ([path, count]) =>
      document.querySelectorAll(`button[title="${CSS.escape(path)}"]`)
        .length ===
      count - 1,
    [sub + "/uploaded.txt", pinCount],
  );
  const { width, height } = page.viewportSize();
  // A tap beside the phone places closes them.
  if (width < 768) await page.mouse.click(width - 8, height / 2);

  // A dropped link keeps the list on screen and comes back on refresh.
  if (process.env.TERMIX_RESTART) {
    execFileSync("sh", ["-c", process.env.TERMIX_RESTART]);
    assert.ok(await (await entry(sub + "/uploaded.txt")).isVisible());
    const refreshed = page.waitForResponse(
      (r) => {
        const url = new URL(r.url());
        return (
          r.ok() &&
          url.pathname.endsWith("/listFiles") &&
          url.searchParams.get("path") === sub
        );
      },
      { timeout: 60000 },
    );
    await button("Refresh").click();
    await (await refreshed).finished();
    await (await entry(sub + "/uploaded.txt")).waitFor();
  }

  await button("Up").click();
  await (await entry(sub)).waitFor();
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
} catch (error) {
  if (process.env.TERMIX_SHOT)
    await browser
      .contexts()[0]
      ?.pages()[0]
      ?.screenshot({ path: process.env.TERMIX_SHOT });
  throw error;
} finally {
  await browser.close();
}
