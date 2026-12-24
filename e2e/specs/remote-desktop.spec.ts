import { expect, test, type Page } from "playwright/test";
import { HOSTS, normal } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { menuItem, openHost } from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });

/** How many different colours the remote picture has. A blank one has one. */
const colours = (page: Page) =>
  page.evaluate(() => {
    const seen = new Set<string>();
    for (const canvas of document.querySelectorAll(
      '[aria-label="Remote screen"] canvas',
    )) {
      if (!(canvas as HTMLCanvasElement).width) continue;
      const small = document.createElement("canvas");
      small.width = small.height = 64;
      const context = small.getContext("2d")!;
      context.drawImage(canvas as HTMLCanvasElement, 0, 0, 64, 64);
      const { data } = context.getImageData(0, 0, 64, 64);
      for (let at = 0; at < data.length; at += 4)
        seen.add(`${data[at]},${data[at + 1]},${data[at + 2]}`);
    }
    return seen.size;
  });

for (const [tool, host] of [
  ["RDP", HOSTS.rdp],
  ["VNC", HOSTS.vnc],
]) {
  test(`${tool}: the desktop shows and the session ends`, async ({ page }) => {
    await openHost(page, host, tool);
    await expect(
      page.getByRole("application", { name: "Remote screen" }),
    ).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(() => colours(page), { timeout: 60_000 })
      .toBeGreaterThan(8);
    await shot(page, "remote-desktop", `${tool.toLowerCase()}-screen`);

    const bar = page.getByRole("toolbar", { name: "Remote desktop toolbar" });
    await bar.getByRole("button", { name: "Screenshot" }).click();
    const saved = page.waitForEvent("download");
    await menuItem(page, "Save as PNG").click();
    expect((await saved).suggestedFilename()).toMatch(/\.png$/);

    await bar.getByRole("button", { name: "Disconnect" }).click();
    await expect(
      page.getByRole("button", { name: /reconnect|connect/i }).first(),
    ).toBeVisible();
    await shot(page, "remote-desktop", `${tool.toLowerCase()}-ended`);
  });
}
