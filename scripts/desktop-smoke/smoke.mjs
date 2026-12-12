import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import os from "node:os";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { connectTarget, typeInTerminal, hasMarker } from "./frame.mjs";
import { scan, checkBinary } from "./architecture.mjs";

const { APP, RESOURCES, ARCH, FORMAT, RUNNER_TEMP } = process.env;
const requireTool = createRequire(
  path.join(RUNNER_TEMP, "smoke-tools/package.json"),
);
const { chromium } = requireTool("playwright-core");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "termix-desktop-"));
const output = path.resolve("desktop-result");
fs.mkdirSync(output, { recursive: true });
const report = { os: process.platform, arch: ARCH, format: FORMAT, checks: [] };
let page;
async function check(name, action) {
  try {
    await action();
    report.checks.push({ name, ok: true });
    return true;
  } catch (e) {
    const detail = e.message.split("Call log:")[0].slice(0, 1500);
    report.checks.push({ name, ok: false, detail });
    if (
      page &&
      !page.isClosed() &&
      report.checks.filter((c) => !c.ok).length <= 4
    )
      await page
        .screenshot({
          path: path.join(output, report.checks.length + ".png"),
          timeout: 3000,
        })
        .catch(() => {});
    return false;
  } finally {
    fs.writeFileSync(path.join(output, "result.json"), JSON.stringify(report));
  }
}
async function until(action, ms = 30000) {
  const deadline = Date.now() + ms;
  do {
    const result = await action();
    if (result) return result;
    await delay(350);
  } while (Date.now() < deadline);
  throw Error("Timed out waiting for " + action.toString().slice(0, 180));
}

async function trustRoot() {
  const { extractFile } = await import(
    pathToFileURL(requireTool.resolve("@electron/asar")).href
  );
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "termix-trust-"));
  for (const file of ["update-verify.cjs", "trust-chain.cjs"])
    fs.writeFileSync(
      path.join(scratch, file),
      extractFile(path.join(RESOURCES, "app.asar"), "electron/" + file),
    );
  fs.symlinkSync(
    path.join(RESOURCES, "app.asar.unpacked/node_modules"),
    path.join(scratch, "node_modules"),
    "junction",
  );
  const verifier = createRequire(import.meta.url)(
    path.join(scratch, "update-verify.cjs"),
  ).sigstoreBundleVerifier({ cachePath: path.join(scratch, "cache") });
  async function asset(name) {
    const response = await fetch(
      "https://github.com/Termix-SSH/Termix/releases/latest/download/" + name,
      { signal: AbortSignal.timeout(30000) },
    );
    assert(response.ok, name + " returned " + response.status);
    return Buffer.from(await response.arrayBuffer());
  }
  await verifier(
    JSON.parse(await asset("SHA256SUMS.sigstore.json")),
    await asset("SHA256SUMS"),
  );
}

function descendants(pid) {
  const rows =
    process.platform === "win32"
      ? JSON.parse(
          execFileSync(
            "powershell",
            [
              "-NoProfile",
              "-Command",
              "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress",
            ],
            { encoding: "utf8" },
          ),
        ).map((p) => [p.ProcessId, p.ParentProcessId])
      : execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" })
          .trim()
          .split("\n")
          .map((line) => line.trim().split(/\s+/).map(Number));
  const ids = new Set([pid]);
  for (let size = 0; size !== ids.size;) {
    size = ids.size;
    for (const [id, parent] of rows) if (ids.has(parent)) ids.add(id);
  }
  return [...ids];
}

// First run setup: skip it when allowed, otherwise turn every plugin on and
// step through it.
async function toShell() {
  const skip = page.getByRole("button", { name: /^(Skip setup|Not now)$/ });
  const allOn = page.getByRole("button", { name: /^Turn all on$/ });
  const next = page.getByRole("button", { name: /^(Next|Done)$/ });
  // Slow runners re-render mid click, so a failed click just tries again.
  const press = (button) =>
    button
      .first()
      .click({ timeout: 5000 })
      .catch(() => {});
  await until(async () => {
    if (await page.locator("[data-rail-item]").first().isVisible()) return true;
    if (await skip.first().isVisible()) await press(skip);
    else if (
      (await next.first().isVisible()) &&
      (await next.first().isEnabled())
    ) {
      if (await allOn.first().isVisible()) await press(allOn);
      await press(next);
    }
    return false;
  }, 180000);
}

const address = "http://127.0.0.1:9333";
async function frameContents(target) {
  const session = await connectTarget(target);
  try {
    return await session.evaluate(
      "({desktop:window.IS_ELECTRON,content:!!document.body?.querySelector('button,input,canvas,svg,img,[role]') || !!document.body?.innerText.trim()})",
    );
  } finally {
    session.close();
  }
}

await check("architecture", () => {
  checkBinary(APP, ARCH);
  scan(RESOURCES, ARCH);
});
await check("sigstore", trustRoot);
const child = spawn(
  APP,
  ["--remote-debugging-port=9333", "--force-renderer-accessibility"],
  {
    env: { ...process.env, TERMIX_DATA_DIR: data },
    stdio: "ignore",
  },
);
let startError;
child.on("error", (e) => {
  startError = e;
});
let browser;
const ready = await check("local-account", async () => {
  await until(async () => {
    if (child.exitCode !== null || child.signalCode || startError)
      throw (
        startError ||
        Error("App exited " + (child.signalCode || child.exitCode))
      );
    return fetch(address + "/json/version")
      .then((r) => r.ok)
      .catch(() => false);
  }, 90000);
  browser = await chromium.connectOverCDP(address);
  page = await until(() =>
    browser
      .contexts()[0]
      ?.pages()
      .find((p) => p.url().startsWith("app://termix/")),
  );
  page.setDefaultTimeout(12000);
  await page.waitForFunction(() =>
    Number.isInteger(window.electronAPI?.backendPort),
  );
  const port = await page.evaluate(() => window.electronAPI.backendPort);
  await until(
    () =>
      fetch("http://localhost:" + port + "/health", {
        signal: AbortSignal.timeout(2500),
      })
        .then((res) => res.ok)
        .catch(() => false),
    90000,
  );
  await toShell();
  assert.equal(await page.locator("input[type=password]:visible").count(), 0);
});
if (ready) {
  await check("bundled-plugins", async () => {
    let states = await page.evaluate(async () => {
      async function call(route, body) {
        const jwt = localStorage.getItem("jwt");
        const response = await fetch(
          "http://localhost:" + window.electronAPI.backendPort + route,
          {
            method: body ? "POST" : "GET",
            credentials: "include",
            headers: {
              "content-type": "application/json",
              ...(jwt ? { Authorization: "Bearer " + jwt } : {}),
            },
            body: body && JSON.stringify(body),
          },
        );
        if (!response.ok) throw Error(route + " returned " + response.status);
        return response.json();
      }
      const bundled = (await call("/plugins")).filter(
        (p) => p.source === "bundled",
      );
      if (bundled.some((p) => p.state !== "active"))
        await call("/plugins/onboarding/apply", {
          choices: Object.fromEntries(bundled.map((p) => [p.id, "enabled"])),
        });
      return (await call("/plugins")).filter((p) => p.source === "bundled");
    });
    const expected = JSON.parse(
      fs.readFileSync("docker/bundled-plugins.json"),
    ).plugins.filter((p) => p.tier !== "full");
    assert(expected.length);
    // Plugins still starting on a slow runner are not failures yet.
    const settled = () =>
      expected.every(
        (plugin) =>
          !["loaded", "activating"].includes(
            states.find((p) => p.id === plugin.id)?.state,
          ),
      );
    await until(async () => {
      if (settled()) return true;
      states = await page.evaluate(async () => {
        const jwt = localStorage.getItem("jwt");
        const response = await fetch(
          "http://localhost:" + window.electronAPI.backendPort + "/plugins",
          {
            credentials: "include",
            headers: jwt ? { Authorization: "Bearer " + jwt } : {},
          },
        );
        if (!response.ok) return [];
        return (await response.json()).filter((p) => p.source === "bundled");
      });
      return settled();
    }, 60000).catch(() => {});
    for (const plugin of expected)
      assert.equal(
        states.find((p) => p.id === plugin.id)?.state,
        "active",
        plugin.id,
      );
    await page.reload();
    await toShell();
  });
  await check("palette", async () => {
    await page.keyboard.press(
      process.platform === "darwin" ? "Meta+k" : "Control+k",
    );
    try {
      await page.locator("[cmdk-input]").fill("Local Terminal");
      await page
        .locator("[cmdk-item]")
        .filter({ hasText: "Local Terminal" })
        .first()
        .waitFor();
    } finally {
      await page.keyboard.press("Escape");
    }
  });
  const rail = page.locator("[data-rail-item][title]:visible");
  const localRail = page
    .locator('[data-rail-item][title^="Local Terminal"]:visible')
    .first();
  const onRail = await check("rail-local-terminal", () =>
    localRail.waitFor({ timeout: 15000 }),
  );
  await check("local-terminal", async () => {
    // Still test the shell from the palette when the rail lacks it.
    if (onRail) await localRail.click();
    else {
      await page.keyboard.press(
        process.platform === "darwin" ? "Meta+k" : "Control+k",
      );
      await page.locator("[cmdk-input]").fill("Local Terminal");
      await page
        .locator("[cmdk-item]")
        .filter({ hasText: "Local Terminal" })
        .first()
        .click();
    }
    const marker = "termix" + randomUUID().replaceAll("-", "");
    const frame = await until(async () => {
      const urls = await page
        .locator("iframe[data-plugin-frame]:visible")
        .evaluateAll((nodes) => nodes.map((n) => n.src));
      const targets = await fetch(address + "/json/list").then((r) => r.json());
      for (const url of urls) {
        const target = targets.find(
          (t) => t.type === "iframe" && t.url === url,
        );
        if (target) {
          const session = await connectTarget(target);
          try {
            if (
              await session.evaluate(
                "!!document.querySelector('.xterm-helper-textarea')",
              )
            )
              return { target };
          } finally {
            session.close();
          }
        } else {
          const attached = page.frames().find((f) => f.url() === url);
          if (await attached?.locator(".xterm").isVisible())
            return { attached };
        }
      }
    });
    if (frame.target)
      return typeInTerminal(frame.target, page.keyboard, marker);
    await frame.attached.locator(".xterm").click();
    await page.keyboard.type("echo " + marker);
    await page.keyboard.press("Enter");
    await until(async () =>
      hasMarker(
        (
          await frame.attached
            .locator(
              ".xterm-rows > div, .xterm-accessibility-tree [role=listitem]",
            )
            .allTextContents()
        ).join("\n"),
        marker,
      ),
    );
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("response", (r) => {
    if (r.status() >= 500) errors.push(r.status() + " " + r.url());
  });
  const titles = await rail.evaluateAll((nodes) => nodes.map((n) => n.title));
  await check("rail-inventory", async () => {
    assert(titles.length, "Empty rail");
    await page.screenshot({ path: path.join(output, "rail.png") });
  });
  for (const title of titles)
    await check("rail/" + title.split("\n")[0], async () => {
      errors.length = 0;
      await rail.filter({ visible: true }).evaluateAll((nodes, title) => {
        const button = nodes.find((n) => n.title === title);
        if (!button) throw Error("Rail item disappeared");
        button.click();
      }, title);
      await delay(1200);
      const frames = await page
        .locator("iframe[data-plugin-frame]:visible")
        .evaluateAll((nodes) => nodes.map((n) => n.src));
      for (const url of frames) {
        // Slow runners can take a few seconds to paint a frame.
        let state;
        await until(async () => {
          const targets = await fetch(address + "/json/list").then((r) =>
            r.json(),
          );
          const target = targets.find(
            (t) => t.type === "iframe" && t.url === url,
          );
          state = await (
            target
              ? frameContents(target)
              : page
                  .frames()
                  .find((f) => f.url() === url)
                  ?.evaluate(() => ({
                    desktop: window.IS_ELECTRON,
                    content:
                      !!document.body.innerText.trim() ||
                      !!document.body.querySelector(
                        "button,input,canvas,svg,img,[role]",
                      ),
                  }))
          ).catch(() => undefined);
          return state?.desktop === true && state.content;
        }, 15000).catch(() => {});
        assert(
          state?.desktop === true && state.content,
          "Blank frame or missing desktop flag: " + new URL(url).pathname,
        );
      }
      assert(!errors.length, errors.join("\n"));
    });
}
await check("quit", async () => {
  assert(page, "No desktop window");
  await page.evaluate(() =>
    window.electronAPI.invoke("save-desktop-settings", { closeToTray: false }),
  );
  const ids = descendants(child.pid);
  await page.close();
  await until(
    () =>
      ids.every((pid) => {
        try {
          process.kill(pid, 0);
          return false;
        } catch (e) {
          return e.code === "ESRCH";
        }
      }),
    10000,
  );
});
if (child.exitCode === null && child.pid) child.kill();
await browser?.close().catch(() => {});
process.exit(report.checks.some((c) => !c.ok) ? 1 : 0);
