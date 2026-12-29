import { expect, test } from "playwright/test";
import { HOSTS, normal } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { onHost, REMOTE } from "../lib/target.ts";
import { openHost } from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });

test("a command runs on the host and its answer shows", async ({ page }) => {
  await openHost(page, HOSTS.ssh, "Terminal");
  const input = page.getByRole("textbox", { name: "Terminal input" });
  await expect(input).toBeAttached();
  // Screen reader mode keeps the lines on screen as text to read.
  await input.focus();
  await page
    .getByRole("button", { name: "Turn on screen reader mode" })
    .focus();
  await page.keyboard.press("Enter");
  const lines = page.locator(".xterm-accessibility-tree");
  await expect(lines).toContainText("$");
  await input.focus();
  await page.keyboard.type(
    `mkdir -p ~/${REMOTE.folder} && echo typed > ~/${REMOTE.folder}/terminal && echo answer-$((6*7))\n`,
  );
  await expect(lines).toContainText("answer-42");
  await expect
    .poll(() => onHost(`cat ~/${REMOTE.folder}/terminal`))
    .toBe("typed");
  await shot(page, "terminal", "command");

  // The screen stays open after a very short session and closes otherwise.
  await page.keyboard.type("exit\n");
  const again = page.getByRole("button", { name: "Reconnect" });
  await expect
    .poll(async () => (await again.isVisible()) || (await lines.count()) === 0)
    .toBe(true);
});

test("two lines from the command box run in the shell", async ({ page }) => {
  await openHost(page, HOSTS.ssh, "Terminal");
  const input = page.getByRole("textbox", { name: "Terminal input" });
  await expect(input).toBeAttached();
  const file = `~/${REMOTE.folder}/box`;
  await onHost(`mkdir -p ~/${REMOTE.folder} && : > ${file}`);
  // Keys typed before the shell is up go nowhere.
  await expect(page.getByText(/E2E server connected/)).toBeVisible();

  // A plain right click copies and pastes; Shift opens the menu.
  await page
    .locator(".xterm-screen")
    .click({ button: "right", modifiers: ["Shift"] });
  await page.getByRole("menuitem", { name: "Command box" }).click();
  const box = page.getByRole("textbox", { name: "Command box" });
  await expect(box).toBeFocused();
  await box.fill(`echo one-$((1+1)) >> ${file}\necho two-$((2+2)) >> ${file}`);
  await shot(page, "terminal", "command-box");
  await box.press("Control+Enter");
  await expect.poll(() => onHost(`cat ${file}`)).toBe("one-2\ntwo-4");
  await expect(box).toHaveValue("");

  await box.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(input).toBeFocused();
});
