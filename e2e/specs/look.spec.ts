import { generateKeyPairSync } from "node:crypto";
import { expect, test } from "playwright/test";
import { Api } from "../lib/api.ts";
import { normal } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { home, openPage, openSettings } from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });

test("closing the theme editor hands focus back to what opened it", async ({
  page,
}) => {
  await home(page);
  await openSettings(page, "Look");
  const make = page.getByRole("button", {
    name: "Make your own theme from this one",
  });
  await make.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape");
  await expect(make).toBeFocused();
});

test("a picked interface font stays after a reload", async ({ page }) => {
  await home(page);
  await page.evaluate(() => localStorage.setItem("termix-ui-font", "inter"));
  await page.reload();
  await expect(page.locator("aside").first()).toBeVisible();
  await page.reload();
  await expect(page.locator("aside").first()).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("termix-ui-font")),
  ).toBe("inter");
});

test("the app keeps clear of a phone's notch and home bar", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const devtools = await context.newCDPSession(page);
  await devtools.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { top: 47, bottom: 34 },
  });
  await home(page);
  const frame = page.locator("#root > *").first();
  await expect
    .poll(async () => (await frame.boundingBox())?.y)
    .toBeGreaterThanOrEqual(47);
  const box = await frame.boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 844)).toBeLessThanOrEqual(844 - 34);
});

test("the search box on a small phone is wide enough to read", async ({
  page,
}) => {
  // A weak key adds the "Needs attention" button to the row.
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 1024,
    publicKeyEncoding: { type: "pkcs1", format: "pem" },
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
  });
  const api = await Api.login(normal);
  const login = await api.call<{ id: number }>("POST", "/credentials", {
    name: "E2E narrow",
    authType: "key",
    username: "narrow",
    key: privateKey,
  });
  try {
    await page.setViewportSize({ width: 360, height: 740 });
    await home(page);
    await openPage(page, "Credentials");
    const main = page.getByRole("main");
    await expect(
      main.getByRole("button", { name: /Needs attention/ }),
    ).toBeVisible();
    const search = main.getByRole("searchbox", { name: "Search" });
    // Typing shows one more button beside it.
    await search.fill("E2E");
    // The text field alone, which was 5 px when the row squeezed it.
    await expect
      .poll(async () => (await search.boundingBox())?.width)
      .toBeGreaterThanOrEqual(60);
    // Neither the name nor its warning is cut off by the row.
    for (const text of ["E2E narrow", "Short RSA key"]) {
      await expect(main.getByText(text, { exact: true })).toBeInViewport({
        ratio: 0.95,
      });
    }
  } finally {
    await api.call("DELETE", `/credentials/${login.id}`);
  }
});
