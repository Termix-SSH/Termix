import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import net from "node:net";
import os from "node:os";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { connectTarget, typeInTerminal, hasMarker } from "./frame.mjs";
import { scan, checkBinary } from "./architecture.mjs";
import { addPlugin } from "./plugin.mjs";
import { checkRegistered } from "./registered.mjs";

const { APP, RESOURCES, ARCH, FORMAT, RUNNER_TEMP, DESKTOP_FILE } = process.env;
const requireTool = createRequire(
  path.join(RUNNER_TEMP, "smoke-tools/package.json"),
);
const { chromium } = requireTool("playwright-core");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "termix-desktop-"));
const output = path.resolve("desktop-result");
fs.mkdirSync(output, { recursive: true });
const report = { os: process.platform, arch: ARCH, format: FORMAT, checks: [] };
let page;
// What the page policy blocked or reported, from start to quit.
const policyFaults = [];
async function check(name, action) {
  try {
    await action();
    report.checks.push({ name, ok: true });
    return true;
  } catch (e) {
    // The call log says which element a Playwright step was waiting on.
    const detail = e.message.slice(0, 1500);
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
  const { extractFile, listPackage, statFile } = await import(
    pathToFileURL(requireTool.resolve("@electron/asar")).href
  );
  const asar = path.join(RESOURCES, "app.asar");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "termix-trust-"));
  // The sigstore packages come from the packaged app too.
  fs.cpSync(
    path.join(RESOURCES, "app.asar.unpacked/node_modules"),
    path.join(scratch, "node_modules"),
    { recursive: true },
  );
  for (const entry of listPackage(asar)) {
    const file = entry.replaceAll("\\", "/").slice(1);
    if (!/^(node_modules|electron)\//.test(file)) continue;
    const stat = statFile(asar, path.normalize(file));
    if (stat.files || stat.link || stat.unpacked) continue;
    const copy = path.join(scratch, file);
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.writeFileSync(copy, extractFile(asar, path.normalize(file)));
  }
  const verifier = createRequire(import.meta.url)(
    path.join(scratch, "electron/update-verify.cjs"),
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

// Each row is id, parent id, name and, on Windows, when it started.
function processes() {
  return process.platform === "win32"
    ? JSON.parse(
        execFileSync(
          "powershell",
          [
            "-NoProfile",
            "-Command",
            "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,@{n='Started';e={$_.CreationDate.Ticks}} | ConvertTo-Json -Compress",
          ],
          { encoding: "utf8" },
        ),
      ).map((p) => [p.ProcessId, p.ParentProcessId, p.Name, p.Started])
    : execFileSync("ps", ["-axo", "pid=,ppid=,comm="], { encoding: "utf8" })
        .trim()
        .split("\n")
        .map((line) => {
          const [id, parent, ...name] = line.trim().split(/\s+/);
          return [Number(id), Number(parent), name.join(" ")];
        });
}

function descendants(pid) {
  const rows = processes();
  const started = new Map(rows.map(([id, , , at]) => [id, at]));
  const ids = new Set([pid]);
  for (let size = 0; size !== ids.size;) {
    size = ids.size;
    // Windows reuses ids, so one older than its parent is not its child.
    for (const [id, parent, , at] of rows)
      if (ids.has(parent) && !(at && at < started.get(parent))) ids.add(id);
  }
  const names = new Map(rows.map(([id, , name]) => [id, name]));
  return [...ids].map((id) => ({ pid: id, name: names.get(id) ?? "?" }));
}

function running(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== "ESRCH";
  }
}

// Waits for the app and everything it started to exit, and names what stayed.
async function allExited(tree, ms = 10000) {
  const deadline = Date.now() + ms;
  let left = tree;
  while ((left = left.filter((p) => running(p.pid))).length) {
    if (Date.now() > deadline)
      throw Error(
        "Still running after quit: " +
          left.map((p) => p.name + " " + p.pid).join(", "),
      );
    await delay(350);
  }
}

// First run: skip it when allowed, otherwise step through it. It can open a
// moment after the shell, once the host list is read, so the shell counts
// only after it has stayed clear for a while.
async function toShell() {
  const skip = page.getByRole("button", { name: /^(Skip|Not now)$/ });
  const next = page.getByRole("button", { name: /^(Next|Done|Open Termix)$/ });
  // Slow runners re-render mid click, so a failed click just tries again.
  const press = (button) =>
    button
      .first()
      .click({ timeout: 5000 })
      .catch(() => {});
  let clearSince = 0;
  await until(async () => {
    const firstRun = await page
      .locator("[data-slot=first-run]")
      .first()
      .isVisible();
    if (
      !firstRun &&
      (await page.locator("aside[data-area=frame]").first().isVisible())
    ) {
      clearSince ||= Date.now();
      return Date.now() - clearSince >= 2500;
    }
    clearSince = 0;
    if (await skip.first().isVisible()) await press(skip);
    else if (
      (await next.first().isVisible()) &&
      (await next.first().isEnabled())
    )
      await press(next);
    return false;
  }, 180000);
}

// Time from launch until the shell or the first run is on screen.
async function timeToUsable(target, since) {
  // The app's script policy blocks string code, so this is a function.
  const usable = () =>
    [
      ...document.querySelectorAll(
        "[data-slot=first-run],aside[data-area=frame]",
      ),
    ].some((e) => e.checkVisibility());
  await target.waitForFunction(usable, null, {
    timeout: 90000,
    polling: 50,
  });
  return Date.now() - since;
}
// A warm start past this fails the run; the goal is under 4 s. Hosted Mac
// runners take 7 to 14 s for a start that is quick elsewhere.
const WARM_START_LIMIT_MS = process.platform === "darwin" ? 20000 : 8000;
const startTimes = {};

const findKey = process.platform === "darwin" ? "Meta+k" : "Control+k";
// A result in the sidebar's Find box.
async function findResult(text) {
  await page.keyboard.press(findKey);
  await page.getByRole("combobox", { name: "Find anything" }).fill(text);
  const option = page.getByRole("option").filter({ hasText: text }).first();
  await option.waitFor();
  return option;
}

// The logo button opens the Pages menu. Pin buttons carry a label, page rows don't.
const pageRows = () =>
  page.locator("[data-slot=popover-content] button:not([aria-label])");
async function openPagesMenu() {
  await page
    .getByRole("button", { name: /^Pages$/ })
    .first()
    .click();
  await pageRows().first().waitFor();
}
async function pageLabels() {
  await openPagesMenu();
  const labels = await pageRows().evaluateAll((nodes) =>
    nodes.map((n) => n.textContent.trim()).filter(Boolean),
  );
  await page.keyboard.press("Escape");
  return labels;
}
async function openPage(label) {
  await openPagesMenu();
  await pageRows()
    .filter({ hasText: label })
    .evaluateAll((nodes, label) => {
      const row = nodes.find((n) => n.textContent.trim() === label);
      if (!row) throw Error("Page disappeared: " + label);
      row.click();
    }, label);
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
await check("registered", () =>
  checkRegistered({
    app: APP,
    resources: RESOURCES,
    format: FORMAT,
    desktopFile: DESKTOP_FILE,
  }),
);
const smokePlugin = addPlugin(path.join(data, "server-data/plugins"));
// A shell the user added, as the app saves it after its own file dialog.
const windows = process.platform === "win32";
const shellFolder = "shell-" + randomUUID().slice(0, 8);
fs.mkdirSync(path.join(data, shellFolder));
fs.writeFileSync(
  path.join(data, "local-shells.json"),
  JSON.stringify([
    {
      id: "user:smoke",
      name: "Smoke shell",
      path: windows ? process.env.ComSpec : "/bin/sh",
      args: windows ? ["/d"] : ["-i"],
      cwd: path.join(data, shellFolder),
    },
  ]),
);
// Named to come first: a long list only draws the rows in view.
const listed = fs.mkdtempSync(path.join(os.homedir(), ".0-termix-smoke-"));
process.on("exit", () => fs.rmSync(listed, { recursive: true, force: true }));
const launchedAt = Date.now();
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
  page.on("console", (m) => {
    if (/content security policy|trusted ?types?/i.test(m.text()))
      policyFaults.push(m.text().slice(0, 300));
  });
  startTimes.coldUsableMs = await timeToUsable(page, launchedAt);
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
  await check("no-shipped-plugins", async () => {
    const plugins = await page.evaluate(async () => {
      const jwt = localStorage.getItem("jwt");
      const response = await fetch(
        "http://localhost:" + window.electronAPI.backendPort + "/plugins",
        {
          credentials: "include",
          headers: jwt ? { Authorization: "Bearer " + jwt } : {},
        },
      );
      if (!response.ok) throw Error("/plugins returned " + response.status);
      return response.json();
    });
    // The app ships its built-in features and no plugin.
    assert.deepEqual(
      plugins.filter((p) => p.source === "bundled").map((p) => p.id),
      [],
    );
    assert(plugins.some((p) => p.source === "builtin"));
  });
  // Its process is plain Node, which reads nothing from inside app.asar.
  await check("sandboxed-plugin", async () => {
    // Hosted Mac runners can miss the 15 s a plugin gets to start, and the
    // server then starts it again. Anywhere else the first ask must work.
    const patience = process.platform === "darwin" ? 60000 : 0;
    const ask = async ([id, patience]) => {
      const base = "http://localhost:" + window.electronAPI.backendPort;
      const jwt = localStorage.getItem("jwt");
      const call = async (path, init = {}) => {
        const response = await fetch(base + path, {
          credentials: "include",
          ...init,
          headers: {
            "Content-Type": "application/json",
            ...(jwt ? { Authorization: "Bearer " + jwt } : {}),
          },
        });
        const text = await response.text();
        if (!response.ok)
          throw Error(path + " " + response.status + " " + text);
        return JSON.parse(text);
      };
      await call("/plugins/" + id + "/state", {
        method: "PATCH",
        body: JSON.stringify({ enabled: true }),
      });
      await call("/plugins/" + id + "/grants", {
        method: "POST",
        body: JSON.stringify({ capability: "network:serve" }),
      });
      const deadline = Date.now() + patience;
      for (;;) {
        try {
          return await call("/plugin-api/" + id + "/check");
        } catch (error) {
          if (Date.now() >= deadline) throw error;
          await new Promise((next) => setTimeout(next, 1000));
        }
      }
    };
    const result = await page.evaluate(ask, [smokePlugin, patience]);
    assert.deepEqual(result, { electron: false, failed: [] });
  });
  await check("find", async () => {
    try {
      await findResult("Local terminal");
    } finally {
      await page.keyboard.press("Escape");
    }
  });
  let titles = [];
  const onPages = await check("pages-local-terminal", async () => {
    titles = await pageLabels();
    assert(titles.includes("Local terminal"), "Pages: " + titles.join(", "));
  });
  await check("local-terminal", async () => {
    // Still test the shell from Find when the page list lacks it.
    if (onPages) await openPage("Local terminal");
    else await (await findResult("Local terminal")).click();
    const marker = "termix" + randomUUID().replaceAll("-", "");
    const frame = await until(async () => {
      // The built-in terminal draws in the page, plugin terminals in a frame.
      const targets = await fetch(address + "/json/list").then((r) => r.json());
      if (await page.locator(".xterm:visible").first().isVisible()) {
        const own = targets.find(
          (t) => t.type === "page" && t.url === page.url(),
        );
        return own ? { target: own } : { attached: page.mainFrame() };
      }
      const urls = await page
        .locator("iframe[data-plugin-frame]:visible")
        .evaluateAll((nodes) => nodes.map((n) => n.src));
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
      return typeInTerminal(
        frame.target,
        page.keyboard,
        "echo " + marker,
        (text) => hasMarker(text, marker),
      );
    await frame.attached.locator(".xterm:visible").first().click();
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
  // Picked over the local terminal. Each shell writes what only it, in its
  // start folder, would. Windows places output with cursor moves, so a file is
  // easier to trust than the screen.
  const gitAnswer = path.join(data, "gitbash.txt").replaceAll("\\", "/");
  const shells = [
    [
      "Smoke shell",
      windows ? "cd> answer.txt" : "pwd > answer.txt",
      path.join(data, shellFolder, "answer.txt"),
      (answer) => answer.endsWith(shellFolder),
    ],
    ...(windows
      ? [
          [
            "Git Bash",
            `echo $OSTYPE > "${gitAnswer}"`,
            gitAnswer,
            // Newer builds of its bash call themselves cygwin.
            (answer) => /^(msys|cygwin)$/.test(answer),
          ],
        ]
      : []),
  ];
  for (const [name, command, file, right] of shells)
    await check("local-shell/" + name, async () => {
      await page
        .getByRole("combobox", { name: "Local terminal shell" })
        .click();
      await page.getByRole("option", { name, exact: true }).click();
      const targets = await fetch(address + "/json/list").then((r) => r.json());
      const own = targets.find(
        (t) => t.type === "page" && t.url === page.url(),
      );
      await typeInTerminal(
        own,
        page.keyboard,
        command,
        () =>
          fs.existsSync(file) && right(fs.readFileSync(file, "utf8").trim()),
      );
    });
  // The home folder in the two file panes, as the local server reads it.
  await check("local-files", async () => {
    await openPage("SFTP");
    await page
      .getByRole("button")
      .filter({ hasText: /^This computer$/ })
      .first()
      .click();
    await page
      .getByText(path.basename(listed), { exact: true })
      .filter({ visible: true })
      .first()
      .waitFor();
  });
  const hostTable = () => page.locator("table[aria-label='Hosts']");
  async function openHosts() {
    await page
      .getByRole("button", { name: /^Hosts$/ })
      .first()
      .click();
    await hostTable().waitFor();
  }
  await check("hosts-page", openHosts);
  await check("shell-fills-window", async () => {
    const gap = await page.evaluate(() => {
      const shell = document.querySelector(".h-dvh");
      return shell
        ? window.innerHeight - shell.getBoundingClientRect().bottom
        : null;
    });
    if (gap === null || Math.abs(gap) > 1)
      throw new Error(`shell ends ${gap}px above the window bottom`);
  });
  await check("add-host", async () => {
    const name = "smoke-" + randomUUID().slice(0, 8);
    await page
      .getByRole("button", { name: /^Add host$/ })
      .first()
      .click();
    await page
      .getByRole("textbox", { name: /^IP or hostname/ })
      .fill("192.0.2.10");
    await page.getByRole("textbox", { name: /^Friendly name/ }).fill(name);
    const save = page.getByRole("button", { name: /^Save$/ });
    await save.click();
    // Saving opens the new host's page, so wait for that before leaving.
    await save.waitFor({ state: "detached", timeout: 20000 });
    await page.getByText(name).first().waitFor();
    await delay(500);
    await openHosts();
    await hostTable().getByText(name).first().waitFor();
    const saved = await page.evaluate(async () => {
      const jwt = localStorage.getItem("jwt");
      const response = await fetch(
        "http://localhost:" + window.electronAPI.backendPort + "/host/db/host",
        {
          credentials: "include",
          headers: jwt ? { Authorization: "Bearer " + jwt } : {},
        },
      );
      return response.ok ? (await response.json()).map((h) => h.name) : [];
    });
    assert(saved.includes(name), "Saved hosts: " + saved.join(", "));
  });
  // Files copied in a remote desktop session, as another program sees them.
  await check("files-on-clipboard", async () => {
    const copied = await page.evaluate(async () => {
      const made = await window.electronAPI.createTempFolder({
        folderName: "files",
        files: ["smoke one.txt", "smoke/two.txt"].map((relativePath) => ({
          relativePath,
          content: "smoke",
        })),
      });
      const area = document.createElement("textarea");
      area.id = "smoke-paste";
      area.addEventListener("paste", (event) => {
        window.smokePasted = Array.from(
          event.clipboardData.files,
          (file) => file.name,
        );
      });
      document.body.append(area);
      return window.electronAPI.copyTempFiles(made.tempId);
    });
    assert.deepEqual(copied, { success: true });
    try {
      await page.locator("#smoke-paste").focus();
      await page.keyboard.press("ControlOrMeta+v");
      const names = await until(
        () => page.evaluate(() => window.smokePasted),
        8000,
      );
      assert.deepEqual(names.sort(), ["smoke", "smoke one.txt"]);
    } finally {
      await page.evaluate(() =>
        document.getElementById("smoke-paste").remove(),
      );
    }
  });
  await check("monitor-window", async () => {
    const seen = await page.evaluate(() => {
      const other = window.open("about:blank", "smoke", "popup");
      const monitor = window.open(
        "about:blank",
        `termix-monitor-${Date.now()}-1`,
        "popup,left=10,top=10,width=640,height=480",
      );
      const canvas = document.createElement("canvas");
      monitor?.document.body.append(canvas);
      const result = {
        other: !!other,
        draws: canvas.ownerDocument === monitor?.document,
        bridge: !!monitor?.electronAPI,
      };
      monitor?.close();
      return result;
    });
    assert.deepEqual(seen, { other: false, draws: true, bridge: false });
  });
  // A link or a file opened while Termix runs, the way the system does it: a
  // second copy gets it and hands it over. Something listens at the address,
  // so a connection made without asking shows.
  let connections = 0;
  const listener = net.createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await new Promise((done) => listener.listen(0, "127.0.0.1", done));
  const target = "127.0.0.1:" + listener.address().port;
  const openWith = (argument) =>
    spawn(APP, [argument], {
      env: { ...process.env, TERMIX_DATA_DIR: data },
      stdio: "ignore",
    });
  const question = () => page.getByText("Connect to this address?");
  async function asksFirst(argument, kind) {
    openWith(argument);
    await question().waitFor({ timeout: 40000 });
    assert.equal(
      await page.getByRole("textbox", { name: /^IP or hostname/ }).inputValue(),
      "127.0.0.1",
    );
    await delay(2500);
    assert.equal(connections, 0, "It connected before anybody said so");
    await page.screenshot({
      path: path.join(output, `asks-${kind}.png`),
    });
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await question().waitFor({ state: "detached" });
    await delay(1000);
    assert.equal(connections, 0, "It connected after Cancel");
  }
  await check("link-off", async () => {
    openWith("ssh://smoke@" + target);
    await page
      .getByText(/links are off/)
      .first()
      .waitFor({ timeout: 40000 });
    assert.equal(await question().count(), 0);
  });
  // Left on, so the uninstall afterwards has it to take back.
  await check("link-asks", async () => {
    await page.evaluate(() =>
      window.electronAPI.invoke("save-desktop-settings", {
        openSshLinks: true,
      }),
    );
    await asksFirst("ssh://smoke:secret@" + target, "ssh");
  });
  await check("rdp-file-asks", async () => {
    const file = path.join(data, "smoke.rdp");
    fs.writeFileSync(
      file,
      `full address:s:${target}\r\nusername:s:smoke\r\nredirectclipboard:i:1\r\n`,
    );
    await asksFirst(file, "rdp");
  });
  listener.close();
  await check("app-lock", async () => {
    const pin = "2580";
    const lockTarget = () =>
      fetch(address + "/json/list")
        .then((r) => r.json())
        .then((all) => all.find((t) => /lock/.test(new URL(t.url).host)));
    await page.evaluate(async (pin) => {
      const { appLock } = window.electronAPI;
      const made = await appLock.setPin(pin);
      if (!made.ok) throw Error("No PIN: " + made.reason);
      await appLock.lock();
    }, pin);
    const lockPage = await connectTarget(await until(lockTarget));
    try {
      // The app's own page has the right PIN here, and still can't open it.
      const answers = await page.evaluate(async (pin) => {
        const { appLock, invoke } = window.electronAPI;
        return Promise.all(
          [
            () => appLock.turnOff(pin),
            () => appLock.setPin("1111", pin),
            () => invoke("lock-page:pin", pin),
            () => invoke("get-desktop-settings"),
          ].map((ask) =>
            Promise.resolve()
              .then(ask)
              .then(
                (answer) => JSON.stringify(answer) ?? "nothing",
                () => "refused",
              ),
          ),
        );
      }, pin);
      assert.deepEqual(answers, Array(4).fill("refused"));
      // Sent after the answer, since the right PIN takes the page away.
      const enter = (text) =>
        lockPage.evaluate(
          `document.getElementById("pin").value = "${text}"; setTimeout(() => document.getElementById("form").requestSubmit()); true`,
        );
      await until(() =>
        lockPage.evaluate("document.getElementById('lock')?.hidden === false"),
      );
      await enter("0000");
      await until(() =>
        lockPage.evaluate("!!document.getElementById('message').textContent"),
      );
      assert(await lockTarget(), "A wrong PIN opened it");
      await enter(pin);
      await until(async () => !(await lockTarget()));
    } finally {
      lockPage.close();
    }
    const off = await page.evaluate(
      (pin) => window.electronAPI.appLock.turnOff(pin),
      pin,
    );
    assert.equal(off.ok, true);
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("response", (r) => {
    if (r.status() >= 500) errors.push(r.status() + " " + r.url());
  });
  await check("pages-inventory", async () => {
    assert(titles.length, "No pages");
    await page.screenshot({ path: path.join(output, "pages.png") });
  });
  for (const title of titles)
    await check("page/" + title, async () => {
      errors.length = 0;
      await openPage(title);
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
if (ready)
  await check("page-policy", () => {
    assert(!policyFaults.length, policyFaults.join("\n"));
  });
await check("quit", async () => {
  assert(page, "No desktop window");
  await page.evaluate(() =>
    window.electronAPI.invoke("save-desktop-settings", { closeToTray: false }),
  );
  const ids = descendants(child.pid);
  await page.close();
  await allExited(ids);
});
if (child.exitCode === null && child.pid) child.kill();
await browser?.close().catch(() => {});
// Start again on the same data, the way people open it every day.
if (report.checks.at(-1)?.ok)
  await check("start-warm", async () => {
    const since = Date.now();
    const again = spawn(APP, ["--remote-debugging-port=9333"], {
      env: { ...process.env, TERMIX_DATA_DIR: data },
      stdio: "ignore",
    });
    let warm;
    try {
      await until(
        () =>
          fetch(address + "/json/version")
            .then((r) => r.ok)
            .catch(() => false),
        90000,
      );
      warm = await chromium.connectOverCDP(address);
      const target = await until(() =>
        warm
          .contexts()[0]
          ?.pages()
          .find((p) => p.url().startsWith("app://termix/")),
      );
      startTimes.warmUsableMs = await timeToUsable(target, since);
      await target.evaluate(() =>
        window.electronAPI.invoke("save-desktop-settings", {
          closeToTray: false,
        }),
      );
      const ids = descendants(again.pid);
      await target.close();
      await allExited(ids);
    } finally {
      if (again.exitCode === null && again.pid) again.kill();
      await warm?.close().catch(() => {});
    }
    assert(
      startTimes.warmUsableMs <= WARM_START_LIMIT_MS,
      "Warm start took " + startTimes.warmUsableMs + " ms",
    );
  });
report.start = startTimes;
fs.writeFileSync(path.join(output, "result.json"), JSON.stringify(report));
// The app's own log, with its start steps timed.
try {
  fs.copyFileSync(
    path.join(data, "termix-main.log"),
    path.join(output, "termix-main.log"),
  );
} catch {
  // No log when the app never started.
}
process.exit(report.checks.some((c) => !c.ok) ? 1 : 0);
