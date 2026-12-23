// The words and colors of the lock window. Main has no translations, so the
// app's page sends them while it is open and they are kept with the lock.
// These are what shows before that. The texts match appLock.screen in en.json.

const { validators: v } = require("./ipc-guard.cjs");

/** @type {import("./types").AppLockTexts} */
const TEXTS = {
  title: "Termix is locked",
  intro: "Your sessions keep running.",
  pin: "PIN",
  unlock: "Unlock",
  wrong: "That PIN is not right.",
  wait: "Too many wrong tries. Try again in {time}.",
  touchId: "Use Touch ID",
  touchIdReason: "unlock the app",
  hello: "Use Windows Hello",
  helloFailed: "Windows Hello did not work. Use your PIN.",
  touchIdFailed: "Touch ID did not work. Use your PIN.",
  forgot: "Forgot PIN",
  startOverTitle: "Start over on this computer?",
  startOverText:
    "Nobody can read your PIN back. Termix can start empty instead, which ends your open sessions. What it has now moves to a folder named set-aside in its data folder, still locked. Hosts you sync with a server come back when you sign in again.",
  startOver: "Start over",
  cancel: "Cancel",
  startOverFailed: "Termix could not start over. Quit it and try again.",
  broken:
    "Termix can't read its lock on this computer. Unlock your system's keyring and start Termix again, or start over.",
};

/** @type {import("./types").AppLockColors} */
const COLORS = {
  background: "#0f0f14",
  field: "#0f0f14",
  text: "#e6e6ea",
  muted: "#a0a0ab",
  border: "#33333d",
  accent: "#3574f0",
  accentText: "#ffffff",
  danger: "#f2777a",
};

const DEFAULT_LOOK = { texts: TEXTS, colors: COLORS };

/**
 * Only the known texts and colors, each of a sane shape.
 * @param {any} look
 * @returns {import("./types").AppLockLook}
 */
function appLockLook(look) {
  const texts = { ...TEXTS };
  const colors = { ...COLORS };
  for (const key of /** @type {(keyof typeof TEXTS)[]} */ (
    Object.keys(TEXTS)
  )) {
    texts[key] = v.string(look?.texts?.[key], { min: 1, max: 600, name: key });
  }
  for (const key of /** @type {(keyof typeof COLORS)[]} */ (
    Object.keys(COLORS)
  )) {
    colors[key] = v.color(look?.colors?.[key], key);
  }
  return { texts, colors };
}

module.exports = { DEFAULT_LOOK, appLockLook };
