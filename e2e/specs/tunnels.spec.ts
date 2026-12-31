import net from "node:net";
import { expect, test } from "playwright/test";
import { baseUrl, HOSTS, normal, target } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { shot } from "../lib/shot.ts";
import { home, inDialog, menuItem, openPage } from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });

const PORT = 28_422;

/** The first bytes an SSH server sends, or null when nothing listens. */
const greeting = () =>
  new Promise<string | null>((done) => {
    const socket = net.connect(PORT, "127.0.0.1");
    socket.setTimeout(5000, () => socket.destroy());
    socket.once("data", (data) => {
      done(data.toString());
      socket.destroy();
    });
    socket.once("error", () => done(null));
    socket.once("close", () => done(null));
  });

test("a tunnel is added, carries traffic, stops and goes", async ({ page }) => {
  // The port opens on the Termix server, so only this machine's is reachable.
  const here = ["localhost", "127.0.0.1"].includes(new URL(baseUrl).hostname);
  await home(page);
  await openPage(page, "Tunnels");
  await shot(page, "tunnels", "empty");
  await page.getByRole("button", { name: "Add tunnel" }).first().click();
  await page.getByRole("combobox", { name: "Through host" }).click();
  await page.getByRole("option", { name: HOSTS.ssh }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("E2E tunnel");
  await page.getByRole("textbox", { name: "Listen port" }).fill(String(PORT));
  await page
    .getByRole("combobox", { name: "Send to address" })
    .fill("127.0.0.1");
  await page
    .getByRole("textbox", { name: "Send to port" })
    .fill(String(target.port));
  await shot(page, "tunnels", "add");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  const row = page.getByRole("row", { name: /E2E tunnel/ });
  await expect(row).toContainText("Disconnected");
  await row.getByRole("button", { name: "Start", exact: true }).click();
  await expect(row).toContainText(/Connected/, { timeout: 40_000 });
  if (here) await expect.poll(greeting).toContain("SSH-2.0");
  await shot(page, "tunnels", "running");
  await row.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(row).toContainText("Disconnected");
  if (here) await expect.poll(greeting).toBe(null);

  await row.getByRole("button", { name: "More actions" }).click();
  await menuItem(page, /^Delete/).click();
  await shot(page, "tunnels", "delete");
  await inDialog(page, "Delete").click();
  await expect(row).toHaveCount(0);
});
