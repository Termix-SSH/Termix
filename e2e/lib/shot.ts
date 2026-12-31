import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";

const folder = process.env.TERMIX_E2E_SHOTS;
const SIZES = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];

/**
 * Saves what is on screen in both themes and both sizes when
 * TERMIX_E2E_SHOTS names a folder, as area/page-state-theme-size.png.
 * An open menu closes when the phone layout takes over, so menus set
 * `menu` and only get the desktop size.
 */
export async function shot(
  page: Page,
  area: string,
  name: string,
  { menu = false } = {},
) {
  if (!folder) return;
  fs.mkdirSync(path.join(folder, area), { recursive: true });
  const before = page.viewportSize() ?? SIZES[0];
  for (const size of menu ? SIZES.slice(0, 1) : SIZES) {
    await page.setViewportSize(size);
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      // The page follows both on its own, a remote screen takes a moment.
      await page.waitForTimeout(400);
      await page.screenshot({
        path: path.join(
          folder,
          area,
          `${name}-${theme}-${size.width}x${size.height}.png`,
        ),
      });
    }
  }
  await page.setViewportSize(before);
  await page.waitForTimeout(200);
}
