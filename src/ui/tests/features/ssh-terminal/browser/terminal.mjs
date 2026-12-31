// Run against the dev app with a Playwright storage state for a fixture account.
// SSH traffic stays in the browser fixture.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  const page = await browser.newPage({
    storageState: process.env.TERMIX_BROWSER_STATE,
    viewport: { width: 1440, height: 900 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  page.on("pageerror", (error) => console.error(error.message));
  page.setDefaultTimeout(10000);
  const messages = [];
  let peer;
  await page.routeWebSocket(/\/plugin-ws\/ssh-terminal\/terminal/, (socket) => {
    peer = socket;
    socket.onMessage((frame) => {
      const message = JSON.parse(frame.toString());
      messages.push(message);
      if (message.type === "ping") {
        socket.send(JSON.stringify({ type: "pong", id: message.data?.id }));
      }
    });
  });
  function send(message) {
    peer.send(JSON.stringify(message));
  }
  async function received(type, predicate = () => true) {
    const deadline = performance.now() + 10000;
    while (performance.now() < deadline) {
      const index = messages.findIndex(
        (m) => m.type === type && predicate(m.data),
      );
      if (index >= 0) return messages.splice(index, 1)[0];
      await delay(10);
    }
    assert.fail("Missing terminal message " + type);
  }
  await page.goto(process.env.TERMIX_BROWSER_URL || "http://localhost:5173");
  const host = page.locator(
    '[data-host-id="' + Number(process.env.TERMIX_HOST_ID) + '"]',
  );
  if (process.env.TERMIX_HOST_FOLDER) {
    const folder = page
      .getByText(process.env.TERMIX_HOST_FOLDER, { exact: true })
      .first();
    await host.or(folder).first().waitFor({ timeout: 30000 });
    if (!(await host.isVisible())) await folder.click();
  }
  await host.click({ modifiers: ["Control"] });
  await received("flow_control");
  const connect = await received("connectToHost");
  assert.ok(connect.data.cols > 0 && connect.data.rows > 0);

  for (const [type, echo, value] of [
    ["password_required", false, "fixture password"],
    ["password_required", true, "2"],
    ["totp_required", false, "123456"],
  ]) {
    send({ type, echo, prompt: "Fixture challenge" });
    const input = page.locator('input[name="totpCode"]:visible');
    await input.fill(value);
    assert.equal(
      await input.getAttribute("type"),
      type === "password_required" && !echo ? "password" : "text",
    );
    await input.press("Enter");
    await received(
      type.replace("required", "response"),
      (data) => data.code === value,
    );
  }
  send({
    type: "host_key_verification_required",
    data: {
      ip: "127.0.0.1",
      port: 22,
      fingerprint: "SHA256:fixture",
      keyType: "ssh-ed25519",
      algorithm: "ssh-ed25519",
    },
  });
  await page.getByRole("button", { name: "Accept & continue" }).click();
  await received(
    "host_key_verification_response",
    (data) => data.action === "accept",
  );
  send({ type: "passphrase_required" });
  const passphrase = page.locator('input[name="passphrase"]:visible');
  await passphrase.fill("fixture passphrase");
  await passphrase.press("Enter");
  await received(
    "reconnect_with_credentials",
    (data) => data.keyPassword === "fixture passphrase",
  );
  send({ type: "connected" });
  const screen = page.locator(".xterm-screen:visible").last();
  await screen.click();
  await page.keyboard.type("x");
  await received("input", (data) => data === "x");

  const marker = "terminal fixture text";
  send({ type: "data", data: marker });
  await received("ack", (count) => count === marker.length);

  async function paste(value) {
    await page.evaluate((text) => navigator.clipboard.writeText(text), value);
    await page.keyboard.press("Control+Shift+v");
  }
  await paste("plain paste");
  await received("input", (data) => data === "plain paste");
  const bracketed = "\x1b[?2004h";
  send({ type: "data", data: bracketed });
  await received("ack", (count) => count === bracketed.length);
  await paste("bracketed paste");
  await received(
    "input",
    (data) => data === "\x1b[200~bracketed paste\x1b[201~",
  );

  send({
    type: "tmux_sessions_available",
    sessions: [
      {
        name: "fixture-shell",
        created: 123,
        lastActivity: 456,
        windows: 2,
        attachedClients: 0,
      },
    ],
  });
  await page.getByRole("button", { name: /fixture-shell/ }).click();
  await received(
    "tmux_attach",
    (data) => data.sessionName === "fixture-shell" && data.created === 123,
  );
  send({
    type: "zdata",
    data: Buffer.from("ordinary shell output").toString("base64"),
  });
  await received("zend");

  await screen.click({ button: "right", modifiers: ["Shift"] });
  await page.getByRole("menuitem", { name: "Select all" }).click();
  await page.keyboard.press("Control+Shift+c");
  await page.waitForFunction(
    (text) =>
      navigator.clipboard.readText().then((value) => value.includes(text)),
    marker,
  );

  async function output(data) {
    send({ type: "data", data });
    await received("ack", (count) => count === data.length);
  }
  send({ type: "tmux_session_attached", sessionName: "fixture-shell" });
  await output("\x1b[?1049h");
  await screen.hover();
  await page.mouse.wheel(0, -120);
  await received(
    "tmux_scroll",
    (data) => data.direction === "up" && data.sessionName === "fixture-shell",
  );
  await output("\x1b[?1049l");
  send({ type: "tmux_detached" });
  await output("\x1b[2J\x1b[Hhttps://example.org/fixture");
  // Keep navigation inside the fixture while checking the link target.
  await page.evaluate(() => {
    window.open = (...args) => {
      window.fixtureLink = args;
      return null;
    };
  });
  await screen.hover({ position: { x: 32, y: 7 } });
  await page.keyboard.down("Control");
  await screen.click({ position: { x: 32, y: 7 } });
  await page.keyboard.up("Control");
  await page.waitForFunction(
    () => window.fixtureLink?.[0] === "https://example.org/fixture",
  );
  assert.deepEqual(await page.evaluate(() => window.fixtureLink.slice(1)), [
    "_blank",
    "noopener,noreferrer",
  ]);
  await output("\r\n" + marker);

  await page.setViewportSize({ width: 1024, height: 700 });
  await received(
    "resize",
    (size) => size.cols > 0 && size.cols < connect.data.cols,
  );
  await screen.click({ button: "right", modifiers: ["Shift"] });
  await page
    .getByRole("menuitem", { name: /^Find|Search/i })
    .first()
    .click();
  const search = page.getByRole("textbox", { name: "Find", exact: true });
  await search.fill(marker);
  await search.press("Escape");
  await screen.click();
  await page.keyboard.press("Tab");
  await received("input", (data) => data === "\t");
  await paste("first line\nsecond line");
  await received(
    "input",
    (data) => data === "\x1b[200~first line\rsecond line\x1b[201~",
  );

  await page.route("**/ssh-terminal/image-upload", (route) =>
    route.fulfill({ json: { shellPath: "/tmp/screen shot.png" } }),
  );
  await screen.evaluate((el) => {
    const data = new DataTransfer();
    data.items.add(
      new File([new Uint8Array([137, 80, 78, 71])], "image.png", {
        type: "image/png",
      }),
    );
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: data,
      }),
    );
  });
  await received("input", (data) => data.includes("'/tmp/screen shot.png'"));

  await screen.click();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", {
    text: "かな",
    selectionStart: 2,
    selectionEnd: 2,
  });
  await cdp.send("Input.insertText", { text: "かな" });
  await received("input", (data) => data.includes("かな"));

  await page.setViewportSize({ width: 390, height: 844 });
  const escapeKey = page.locator("button[title='Esc']:visible").last();
  await escapeKey.waitFor();
  await screen.click();
  await page.keyboard.type("y");
  await received("input", (d) => d === "y");
  await escapeKey.click();
  await received("input", (data) => data === "\x1b");

  await output("\x1b[?2004l\x1b[2J\x1b[Hphone selection");
  const rect = await screen.boundingBox();
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const points = [{ x: rect.x + 10, y: rect.y + 5 }];
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: points,
  });
  await delay(650);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await page.getByRole("menuitem", { name: "Copy", exact: true }).click();
  await page.waitForFunction(async () =>
    (await navigator.clipboard.readText()).includes("phone selection"),
  );
  await screen.click();
  await paste("first line\nsecond line");
  const pasteDialog = page.locator("[role=dialog],[role=alertdialog]").last();
  await pasteDialog.getByRole("button", { name: /^Cancel/ }).click();
  assert.ok(
    !messages.some((m) => m.type === "input" && m.data.includes("first line")),
  );
  await screen.click();
  await paste("first line\nsecond line");
  await pasteDialog.getByRole("button", { name: /^Paste/ }).click();
  await received("input", (data) => data === "first line\rsecond line");

  send({ type: "disconnected", graceful: false });
  const retry = page
    .getByRole("button", { name: /^(Reconnect|Retry|Try again)$/i })
    .last();
  await retry.click();
  await received("connectToHost");
  console.log(
    "Terminal socket, prompts, typing, output, paste, resize and search passed",
  );
} finally {
  await browser.close();
}
