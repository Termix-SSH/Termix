// Proves an update from the last stable version keeps what people saved.
//   node update.mjs before   starts the old app and saves a host in it
//   node update.mjs after    starts this build on the same data
// APP is the program, UPDATE_DATA the data folder both share.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

const [, , mode] = process.argv;
const { APP, UPDATE_DATA, RUNNER_TEMP } = process.env;
const { chromium } = createRequire(
  path.join(RUNNER_TEMP, "smoke-tools/package.json"),
)("playwright-core");
const address = "http://127.0.0.1:9333";
const HOST = {
  name: "Kept after the update",
  ip: "192.0.2.10",
  port: 2222,
  username: "ann",
  authType: "password",
  password: "kept-password",
};

async function until(what, action, ms = 90000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const result = await Promise.resolve()
      .then(action)
      .catch(() => null);
    if (result) return result;
    if (Date.now() > deadline) throw new Error("Timed out: " + what);
    await delay(350);
  }
}

/** Calls the local server the way the app's page does. */
function api(page, url, init) {
  return page.evaluate(
    async ([url, init]) => {
      const jwt = localStorage.getItem("jwt");
      const response = await fetch(
        "http://localhost:" + window.electronAPI.backendPort + url,
        {
          credentials: "include",
          ...init,
          headers: {
            "Content-Type": "application/json",
            ...(jwt ? { Authorization: "Bearer " + jwt } : {}),
          },
        },
      );
      const text = await response.text();
      if (!response.ok) throw Error(url + " " + response.status + " " + text);
      return JSON.parse(text);
    },
    [url, init],
  );
}

fs.mkdirSync(UPDATE_DATA, { recursive: true });
const child = spawn(APP, ["--remote-debugging-port=9333"], {
  env: { ...process.env, TERMIX_DATA_DIR: UPDATE_DATA },
  stdio: "ignore",
});
const exited = new Promise((done) => child.on("exit", done));
try {
  await until("the app to start", () =>
    fetch(address + "/json/version").then((r) => r.ok),
  );
  const browser = await chromium.connectOverCDP(address);
  const page = await until("its page", () =>
    browser
      .contexts()[0]
      ?.pages()
      .find((p) => p.url().startsWith("app://termix/")),
  );
  // The local account signs itself in.
  const hosts = await until("the host list", () =>
    api(page, "/host/db/host").then((list) => ({ list })),
  );
  const version = await page.evaluate(() => window.electronAPI.getAppVersion());
  if (mode === "before") {
    await api(page, "/host/db/host", {
      method: "POST",
      body: JSON.stringify(HOST),
    });
    await page.evaluate(() =>
      window.electronAPI.invoke("save-desktop-settings", {
        closeToTray: false,
      }),
    );
    fs.writeFileSync(path.join(UPDATE_DATA, "old-version"), version);
  } else {
    const old = fs.readFileSync(path.join(UPDATE_DATA, "old-version"), "utf8");
    assert.notEqual(version, old, "The old version is still installed");
    const kept = hosts.list.find((host) => host.name === HOST.name);
    assert(kept, "The host is gone");
    const { ip, port, username, authType } = HOST;
    assert.partialDeepStrictEqual(kept, { ip, port, username, authType });
    const settings = await page.evaluate(() =>
      window.electronAPI.invoke("get-desktop-settings"),
    );
    assert.equal(settings.closeToTray, false, "The desktop settings are gone");
  }
  console.log(mode, version);
  // Lets the server write its database before it goes.
  await page.close().catch(() => {});
  const quit = await Promise.race([exited, delay(20000, "timeout")]);
  assert.notEqual(quit, "timeout", "It did not quit");
} catch (error) {
  const log = path.join(UPDATE_DATA, "termix-main.log");
  if (fs.existsSync(log))
    console.error(
      fs.readFileSync(log, "utf8").split("\n").slice(-60).join("\n"),
    );
  console.error(error);
  child.kill();
  process.exit(1);
}
process.exit(0);
