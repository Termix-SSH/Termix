// The main jobs with no mouse at all: sign in, add a host, connect, leave the
// terminal, work with its files, send one up, run a snippet, split the screen,
// share the host and change a setting. Every stop on the way must be in view,
// not under another part (WCAG 2.4.11), and show its focus.
import path from "node:path";

const NAME = `Keys ${Date.now() % 10000}`;

/** What has the focus, and what is wrong with how it shows. */
function look() {
  const el = document.activeElement;
  if (!el || el === document.body) return { name: "", faults: [] };
  const name = (
    el.getAttribute("aria-label") ||
    el.labels?.[0]?.textContent ||
    el.getAttribute("placeholder") ||
    el.textContent ||
    el.tagName
  )
    .trim()
    .slice(0, 60);
  const box = el.getBoundingClientRect();
  // Screen reader only targets have nothing to see.
  if (box.width < 3 || box.height < 3) return { name, faults: [] };
  const faults = [];
  const points = [
    [box.left + box.width / 2, box.top + box.height / 2],
    [box.left + 3, box.top + 3],
    [box.right - 3, box.bottom - 3],
  ];
  const seen = points.some(([x, y]) => {
    const top = document.elementFromPoint(x, y);
    // A message goes away by itself or with its close button.
    if (top?.closest("[data-sonner-toaster]")) return true;
    return top && (el.contains(top) || top.contains(el));
  });
  if (!seen) faults.push("is hidden behind something");
  const style = getComputedStyle(el);
  const ring =
    (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) ||
    style.boxShadow !== "none" ||
    el.matches("input, textarea, [contenteditable], [tabindex='-1']");
  if (!ring) faults.push("does not show its focus");
  return { name, faults };
}

export async function walkKeyboard(browser, app, { USER, PASS, OUT }) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const faults = new Set();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  let step = "";
  const press = async (...keys) => {
    for (const key of keys) {
      await page.keyboard.press(key);
      // Menus move their focus a moment later.
      await page.waitForTimeout(90);
    }
  };
  const focused = (target) =>
    target.evaluateAll((els) => els[0] === document.activeElement && !!els[0]);
  /** Tabs until the target has the focus. */
  const tabTo = async (target, { key = "Tab", most = 90 } = {}) => {
    const passed = [];
    for (let i = 0; i <= most; i++) {
      if (await focused(target)) return;
      await press(key);
      const { name, faults: wrong } = await page.evaluate(look);
      passed.push(name);
      for (const fault of wrong) faults.add(`${step}: "${name}" ${fault}`);
    }
    throw new Error(
      `${key} never reached ${target}, it went ${passed.slice(-15).join(" > ")}`,
    );
  };
  const type = async (target, text) => {
    await tabTo(target);
    await press("Control+a");
    await page.keyboard.type(text);
  };
  const steps = {
    async "sign in"() {
      await page.goto(app.url);
      await page.locator("input[type=password]").waitFor();
      await type(page.getByLabel("Username"), USER);
      await type(page.locator("input[type=password]"), PASS);
      await press("Enter");
      await page.getByRole("tree").waitFor();
    },
    async "add a host"() {
      await tabTo(page.getByRole("button", { name: "Add host", exact: true }));
      await press("Enter");
      const item = page.getByRole("menuitem", { name: /^Add host/ });
      if (await item.first().isVisible()) await press("Enter");
      const main = page.locator("main");
      await type(main.getByLabel("IP or hostname", { exact: true }), app.ip);
      await type(main.getByLabel("Friendly name", { exact: true }), NAME);
      await type(main.getByLabel("Username", { exact: true }), "walk");
      await type(main.getByLabel("Password", { exact: true }), "fixture-pass");
      await tabTo(main.getByRole("button", { name: "Save", exact: true }), {
        key: "Shift+Tab",
      });
      await press("Enter");
      await page.getByRole("treeitem", { name: NAME }).waitFor();
    },
    async connect() {
      await press("Control+Shift+F6");
      await tabTo(page.locator("[role=treeitem][tabindex='0']"));
      await page.keyboard.type(NAME);
      await page.waitForTimeout(200);
      await press("Enter");
      // A host nobody connected to before asks about its key, and has the focus.
      const ask = page.getByRole("dialog", { name: "Verify SSH host key" });
      await ask.waitFor();
      if (!(await focused(ask)))
        throw new Error("the host key question did not take the focus");
      await tabTo(ask.getByRole("button", { name: "Accept & continue" }));
      await press("Enter");
      await page.waitForFunction(() =>
        document.activeElement?.matches(".xterm-helper-textarea"),
      );
    },
    async "leave the terminal"() {
      await press("Tab", "Tab");
      if (!(await focused(page.locator(".xterm-helper-textarea"))))
        throw new Error("Tab did not go to the shell");
      await press("Control+Shift+F6");
      if (!(await focused(page.getByRole("tab", { name: "Terminal" }))))
        throw new Error("the leave key did not reach the tool tabs");
    },
    async "open Files"() {
      await press("ArrowRight");
      if (await focused(page.getByRole("tab", { name: "Files" })))
        await press("Enter");
      else throw new Error("the arrow keys did not reach Files");
      const notes = page.locator('[data-file-path$="/notes.txt"]');
      await notes.waitFor();
      const picked = () =>
        notes.evaluate(
          (el) =>
            el.closest("[aria-selected=true]") !== null ||
            el.querySelector("[aria-selected=true]") !== null,
        );
      await tabTo(page.getByRole("grid"));
      for (let i = 0; i < 12; i++) {
        if (await picked()) break;
        await press("ArrowRight");
      }
      if (!(await picked()))
        throw new Error("the arrow keys did not pick a file");
      await press("F2");
      const name = page.getByRole("grid").getByRole("textbox");
      await name.waitFor();
      await press("Control+a");
      await page.keyboard.type("renamed.txt");
      await press("Enter");
      const renamed = page.locator('[data-file-path$="/renamed.txt"]');
      await renamed.waitFor();
      if (!(await focused(page.getByRole("grid"))))
        throw new Error("the focus did not come back to the files");
      await press("F2");
      await name.waitFor();
      await press("Control+a");
      await page.keyboard.type("notes.txt");
      await press("Enter");
      await notes.waitFor();
    },
    async "transfer a file"() {
      const upload = page
        .locator("main")
        .getByRole("button", { name: /^Upload/ })
        .first();
      // Listening early: the browser needs a moment before it reports choosers.
      const chooser = page.waitForEvent("filechooser", { timeout: 60_000 });
      await tabTo(upload, { key: "Shift+Tab" });
      await press("Enter");
      const item = page.getByRole("menuitem", { name: /^Upload file/ });
      if (await item.isVisible()) await press("Enter");
      await (
        await chooser
      ).setFiles({
        name: "keys.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("sent by keyboard\n"),
      });
      await page.locator('[data-file-path$="/keys.txt"]').waitFor();
    },
    async "run a snippet"() {
      // Back to the terminal over the tool tabs, one tab stop with arrows.
      await tabTo(page.getByRole("tab", { name: "Files", exact: true }), {
        key: "Shift+Tab",
      });
      await press("ArrowLeft", "Enter");
      await page.waitForFunction(() =>
        document.activeElement?.matches(".xterm-helper-textarea"),
      );
      await press("Control+Shift+F6", "Control+k");
      await page.keyboard.type("Say hello");
      await page.getByRole("option", { name: /Say hello/ }).waitFor();
      await press("Enter");
      await page.getByText(/Ran "Say hello"/).waitFor();
    },
    async "split the screen"() {
      await tabTo(
        page.getByRole("button", { name: "Split screen", exact: true }),
      );
      await press("Enter");
      const right = page.getByRole("menuitem", { name: /Split right/ });
      await right.waitFor();
      for (let i = 0; i < 8 && !(await focused(right)); i++)
        await press("ArrowDown");
      await press("Enter");
      await page.locator("[data-split-pane-id]").nth(1).waitFor();
    },
    async "share a host"() {
      await tabTo(page.locator("[role=treeitem][tabindex='0']"));
      await page.keyboard.type(NAME);
      await page.waitForTimeout(200);
      // The type to search box has focus. Escape puts it on the match.
      await press("Escape");
      const row = page.getByRole("treeitem", { name: new RegExp(NAME) });
      await page.waitForTimeout(300);
      if (!(await focused(row)))
        throw new Error("Escape did not put the focus on the match");
      await press("Shift+F10");
      const share = page.getByRole("menuitem", { name: /^Share/ });
      await share.waitFor();
      for (let i = 0; i < 20 && !(await focused(share)); i++)
        await press("ArrowDown");
      await press("Enter");
      await tabTo(page.getByRole("button", { name: /guest/ }));
      await press("Enter");
      await tabTo(page.getByRole("button", { name: "Share (1)" }));
      await press("Enter");
      await page.getByText("Shared", { exact: true }).first().waitFor();
      await press("Escape");
    },
    async "change a setting"() {
      await press("Control+Shift+F6");
      await tabTo(page.getByRole("button", { name: "Settings", exact: true }));
      await press("Enter");
      const toggle = page.locator("main").getByRole("switch");
      await toggle.first().waitFor();
      await tabTo(toggle);
      const before = await toggle.first().getAttribute("aria-checked");
      await press("Space");
      await page.waitForTimeout(500);
      if ((await toggle.first().getAttribute("aria-checked")) === before)
        throw new Error("Space did not change the switch");
      await press("Space");
    },
  };
  let ok = true;
  for (const [name, run] of Object.entries(steps)) {
    step = name;
    try {
      await run();
      console.log(`ok    keyboard: ${name}`);
    } catch (error) {
      ok = false;
      console.log(`FAIL  keyboard: ${name}: ${error.message.split("\n")[0]}`);
      const { name: at } = await page.evaluate(look);
      console.log(`      focus is on "${at}"`);
      for (const line of errors.slice(-5)) console.log(`      ${line}`);
      await page.screenshot({ path: path.join(OUT, "keyboard.png") });
      break;
    }
  }
  for (const fault of faults) console.log(`FAIL  keyboard: ${fault}`);
  await context.close();
  return ok && !faults.size;
}
