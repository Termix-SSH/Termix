// The lock window's page. It shows the question and passes answers to main,
// which decides. Nothing here can open the app.

/** @type {import("../types").LockPageBridge} */
const bridge = /** @type {any} */ (window).lockPage;

/**
 * @template {HTMLElement} [T=HTMLElement]
 * @param {string} id
 * @returns {T}
 */
const element = (id) => /** @type {T} */ (document.getElementById(id));

const input = /** @type {HTMLInputElement} */ (element("pin"));
const unlock = /** @type {HTMLButtonElement} */ (element("unlock"));
const biometric = /** @type {HTMLButtonElement} */ (element("biometric"));
const message = element("message");

/** @type {import("../types").LockPageState} */
let state;
let waitUntil = 0;
/** @type {ReturnType<typeof setInterval> | undefined} */
let timer;

/** @param {string} text */
const fromBase64Url = (text) =>
  Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
    c.charCodeAt(0),
  );

/** @param {ArrayBuffer} buffer */
const toBase64Url = (buffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** @param {number} ms */
function clock(ms) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Counts down, with the field off until the next try is allowed. */
function showWait() {
  const left = waitUntil - performance.now();
  const waiting = left > 0;
  input.disabled = waiting;
  unlock.disabled = waiting;
  if (waiting) {
    message.textContent = state.look.texts.wait.replace("{time}", clock(left));
    timer ??= setInterval(showWait, 500);
    return;
  }
  if (!timer) return;
  clearInterval(timer);
  timer = undefined;
  message.textContent = "";
  input.focus();
}

/** @param {number} ms */
function waitFor(ms) {
  waitUntil = performance.now() + ms;
  showWait();
}

/** The first right PIN after Windows Hello was turned on makes its key. */
async function createHello(/** @type {{ challenge: string }} */ { challenge }) {
  let answer = null;
  try {
    const made = /** @type {any} */ (
      await navigator.credentials.create({
        publicKey: {
          challenge: fromBase64Url(challenge),
          rp: { id: location.hostname, name: "Termix" },
          user: {
            id: crypto.getRandomValues(new Uint8Array(16)),
            name: "Termix",
            displayName: "Termix",
          },
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 },
          ],
          authenticatorSelection: {
            authenticatorAttachment: "platform",
            userVerification: "required",
            residentKey: "discouraged",
          },
          attestation: "none",
          timeout: 60_000,
        },
      })
    );
    answer = {
      id: made.id,
      algorithm: made.response.getPublicKeyAlgorithm(),
      publicKey: toBase64Url(made.response.getPublicKey()),
      clientData: toBase64Url(made.response.clientDataJSON),
      authenticator: toBase64Url(made.response.getAuthenticatorData()),
    };
  } catch {
    // No Hello here, or the person said no. The PIN was right either way.
  }
  await bridge.helloCreated(answer);
}

async function unlockWithHello() {
  const asked = await bridge.helloAsk();
  if (!asked) return false;
  const got = /** @type {any} */ (
    await navigator.credentials.get({
      publicKey: {
        challenge: fromBase64Url(asked.challenge),
        rpId: location.hostname,
        allowCredentials: [
          {
            type: "public-key",
            id: fromBase64Url(asked.id),
            transports: ["internal"],
          },
        ],
        userVerification: "required",
        timeout: 60_000,
      },
    })
  );
  return bridge.helloUnlock({
    clientData: toBase64Url(got.response.clientDataJSON),
    authenticator: toBase64Url(got.response.authenticatorData),
    signature: toBase64Url(got.response.signature),
  });
}

element("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!input.value || unlock.disabled) return;
  const pin = input.value;
  input.value = "";
  message.textContent = "";
  unlock.disabled = true;
  try {
    const result = await bridge.pin(pin);
    if (result.ok) {
      if (result.createHello) await createHello(result.createHello);
      return;
    }
    if (result.reason === "wait") waitFor(result.waitMs ?? 0);
    else if (result.reason === "wrong") {
      message.textContent = state.look.texts.wrong;
    }
  } finally {
    unlock.disabled = waitUntil > performance.now();
    input.focus();
  }
});

biometric.addEventListener("click", async () => {
  message.textContent = "";
  biometric.disabled = true;
  try {
    const opened = await (state.touchId ? bridge.touchId() : unlockWithHello());
    if (!opened) throw new Error("Not unlocked");
  } catch {
    message.textContent = state.touchId
      ? state.look.texts.touchIdFailed
      : state.look.texts.helloFailed;
    input.focus();
  } finally {
    biometric.disabled = false;
  }
});

/** @param {boolean} resetting */
function showReset(resetting) {
  element("lock").hidden = resetting;
  element("reset").hidden = !resetting;
  element("reset-message").textContent = "";
  if (resetting) element("cancel").focus();
  else input.focus();
}
element("forgot").addEventListener("click", () => showReset(true));
element("cancel").addEventListener("click", () => showReset(false));
element("start-over").addEventListener("click", async () => {
  if (!(await bridge.startOver())) {
    element("reset-message").textContent = state.look.texts.startOverFailed;
  }
});

void bridge.state().then((loaded) => {
  state = loaded;
  const { texts, colors } = state.look;
  const lang = state.look.lang ?? "en";
  document.documentElement.lang = lang;
  document.documentElement.dir = /^(ar|fa|he|ur)(-|$)/.test(lang)
    ? "rtl"
    : "ltr";
  const style = document.documentElement.style;
  for (const [name, color] of Object.entries(colors)) {
    style.setProperty(
      `--${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
      color,
    );
  }
  element("title").textContent = texts.title;
  element("intro").textContent = state.broken ? texts.broken : texts.intro;
  element("pin-label").textContent = texts.pin;
  unlock.textContent = texts.unlock;
  biometric.textContent = state.touchId ? texts.touchId : texts.hello;
  biometric.hidden = !state.touchId && !state.hello;
  element("forgot").textContent = texts.forgot;
  element("reset-title").textContent = texts.startOverTitle;
  element("reset-text").textContent = texts.startOverText;
  element("cancel").textContent = texts.cancel;
  element("start-over").textContent = texts.startOver;
  element("form").hidden = state.broken;
  if (state.broken) element("forgot").textContent = texts.startOver;
  element("lock").hidden = false;
  input.focus();
  if (state.waitMs > 0) waitFor(state.waitMs);
});
