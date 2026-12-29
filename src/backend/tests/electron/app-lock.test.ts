import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeElectron,
  fakeSettings,
  fakeState,
  FakeWindow,
} from "./fake-electron";

const require = createRequire(import.meta.url);
const { createAppLock } = require("../../../../electron/app-lock.cjs");
const { createIpcGuard } = require("../../../../electron/ipc-guard.cjs");
const { createLinkQueue } = require("../../../../electron/deep-link.cjs");
const { showMainWindow } = require("../../../../electron/main-window.cjs");
const { servePage } = require("../../../../electron/app-lock-window.cjs");
const { DEFAULT_LOOK } = require("../../../../electron/app-lock-look.cjs");

const PIN = "4821";
const ORIGIN = "https://app-lock.termix.site";

type Electron = ReturnType<typeof fakeElectron>;
type Options = {
  platform?: NodeJS.Platform;
  electron?: Electron;
};

function harness({
  platform = "linux",
  electron = fakeElectron(),
}: Options = {}) {
  FakeWindow.made = [];
  const state = fakeState({ mainWindow: new FakeWindow() });
  const links = createLinkQueue();
  const onTurned = vi.fn();
  const file = path.join(electron.userData, "app-lock.json");
  const lock = createAppLock({
    electron,
    state,
    file,
    dataDir: electron.userData,
    appRoot: "/app",
    desktopSettings: fakeSettings({ closeToTray: true }),
    links,
    onTurned,
    log: vi.fn(),
    platform,
  });
  state.appLock = lock;
  lock.watch();

  const lockWindow = () =>
    FakeWindow.made.find(
      (window) => !window.destroyed && window.options.title === "Termix",
    );
  /** A call from the lock window's page, or from any other window. */
  const ask = async (channel: string, input?: unknown, from = lockWindow()) => {
    const handler = electron.ipcMain.handle.mock.calls
      .filter(([name]) => name === `lock-page:${channel}`)
      .at(-1)?.[1];
    if (from === lockWindow() && from) {
      from.webContents.mainFrame.url = `${ORIGIN}/`;
    }
    return handler(
      { sender: from?.webContents, senderFrame: from?.webContents.mainFrame },
      input,
    );
  };
  return { electron, state, links, onTurned, file, lock, lockWindow, ask };
}

async function locked(options?: Options) {
  const made = harness(options);
  made.lock.start();
  await made.lock.setPin(PIN);
  made.lock.lock();
  return made;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "Date", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a disk that can't be written", () => {
  it("still opens with the right PIN", async () => {
    const { lock, ask, file } = await locked();
    // The new file is written next to the old one first.
    fs.mkdirSync(`${file}.tmp`);
    expect(await ask("pin", "0000")).toMatchObject({ reason: "wrong" });
    expect(await ask("pin", PIN)).toMatchObject({ ok: true });
    expect(lock.isLocked()).toBe(false);
  });

  it("keeps the old PIN and choices when the new ones are not saved", async () => {
    const { lock, file } = harness();
    lock.start();
    fs.mkdirSync(`${file}.tmp`);
    await expect(lock.setPin(PIN)).rejects.toThrow();
    expect(lock.settings().on).toBe(false);
    fs.rmdirSync(`${file}.tmp`);
    await lock.setPin(PIN);
    fs.mkdirSync(`${file}.tmp`);
    await expect(lock.setPin("9999", PIN)).rejects.toThrow();
    expect(() => lock.choose({ delay: 60 })).toThrow();
    expect(lock.settings().delay).toBe(5);
    expect(await lock.turnOff(PIN)).toMatchObject({ ok: true });
  });
});

describe("when the app locks", () => {
  it("stays open until a PIN is set", () => {
    const { lock, electron } = harness();
    lock.start();
    expect(lock.lock()).toBe(false);
    electron.powerMonitor.emit("suspend");
    vi.advanceTimersByTime(3 * 3600_000);
    expect(lock.isLocked()).toBe(false);
  });

  it("locks after the chosen time without input", async () => {
    const { lock, state, electron } = harness();
    lock.start();
    await lock.setPin(PIN);
    lock.choose({ delay: 1 });
    electron.app.emit("web-contents-created", {}, state.mainWindow.webContents);

    vi.advanceTimersByTime(50_000);
    state.mainWindow.webContents.emit("input-event");
    vi.advanceTimersByTime(50_000);
    // Typing inside a frame.
    state.mainWindow.webContents.emit("before-input-event");
    vi.advanceTimersByTime(50_000);
    expect(lock.isLocked()).toBe(false);
    vi.advanceTimersByTime(20_000);
    expect(lock.isLocked()).toBe(true);
  });

  it("never locks by itself when the time is off", async () => {
    const { lock } = harness();
    lock.start();
    await lock.setPin(PIN);
    lock.choose({ delay: 0 });
    vi.advanceTimersByTime(24 * 3600_000);
    expect(lock.isLocked()).toBe(false);
  });

  it.each(["suspend", "resume", "lock-screen"])(
    "locks on %s, unless that is off",
    async (event) => {
      const { lock, electron } = harness();
      lock.start();
      await lock.setPin(PIN);
      lock.choose({ onSleep: false });
      electron.powerMonitor.emit(event);
      expect(lock.isLocked()).toBe(false);
      lock.choose({ onSleep: true });
      electron.powerMonitor.emit(event);
      expect(lock.isLocked()).toBe(true);
    },
  );

  it("starts locked, and opens the main window only after the PIN", async () => {
    const first = harness();
    first.lock.start();
    await first.lock.setPin(PIN);

    const { lock, ask, state } = harness({ electron: first.electron });
    state.mainWindow = null;
    const openMain = vi.fn();
    lock.start();
    lock.whenOpen(openMain);
    expect(lock.isLocked()).toBe(true);
    expect(openMain).not.toHaveBeenCalled();
    expect(await ask("pin", PIN)).toEqual({ ok: true });
    expect(openMain).toHaveBeenCalledOnce();
  });
});

describe("while the app is locked", () => {
  it("hides every other window, and ones that show later", async () => {
    const { electron, state, lock, lockWindow } = harness();
    lock.start();
    await lock.setPin(PIN);
    const extra = new FakeWindow();
    const minimized = new FakeWindow();
    minimized.visible = false;
    minimized.minimized = true;
    const neverShown = new FakeWindow();
    neverShown.visible = false;
    for (const window of FakeWindow.made)
      electron.app.emit("browser-window-created", {}, window);

    lock.lock();
    expect(state.mainWindow.visible).toBe(false);
    expect(state.mainWindow.webContents.closeDevTools).toHaveBeenCalled();
    expect(extra.visible).toBe(false);
    expect(lockWindow()?.visible).toBe(true);

    state.mainWindow.show();
    expect(state.mainWindow.visible).toBe(false);
    const late = new FakeWindow();
    electron.app.emit("browser-window-created", {}, late);
    await new Promise((resolve) => setImmediate(resolve));
    expect(late.visible).toBe(false);

    showMainWindow(state);
    expect(state.mainWindow.visible).toBe(false);
    expect(neverShown.show).not.toHaveBeenCalled();
  });

  it("does not hide itself, though it shows while it is being made", async () => {
    const electron = fakeElectron();
    electron.BrowserWindow = class extends FakeWindow {
      constructor(options: Record<string, unknown>) {
        super(options);
        electron.app.emit("browser-window-created", {}, this);
        this.show();
      }
    } as typeof FakeWindow;
    const { lockWindow } = await locked({ electron });
    await new Promise((resolve) => setImmediate(resolve));
    expect(lockWindow()?.visible).toBe(true);
  });

  it("leaves full screen first on macOS, unseen", async () => {
    const { lock, state } = harness({ platform: "darwin" });
    lock.start();
    await lock.setPin(PIN);
    state.mainWindow.fullScreen = true;
    lock.lock();
    expect(state.mainWindow.setOpacity.mock.calls).toEqual([[0], [1]]);
    expect(state.mainWindow.fullScreen).toBe(false);
    expect(state.mainWindow.visible).toBe(false);
  });

  it("refuses the app page, also on the lock window's channels", async () => {
    const { electron, state, lock, ask } = await locked();
    const save = vi.fn(() => "saved");
    createIpcGuard({
      ipcMain: electron.ipcMain,
      getMainWindow: () => state.mainWindow,
      isAppUrl: (url: string) => url.startsWith("app://termix/"),
      isLocked: lock.isLocked,
    }).handle("any-channel", save);
    const call = electron.ipcMain.handle.mock.calls.at(-1)?.[1];
    const event = {
      sender: state.mainWindow.webContents,
      senderFrame: state.mainWindow.webContents.mainFrame,
    };
    expect(() => call(event)).toThrow("Termix is locked");
    expect(save).not.toHaveBeenCalled();

    for (const channel of [
      "state",
      "pin",
      "touch-id",
      "hello-ask",
      "hello-unlock",
      "hello-created",
      "start-over",
    ]) {
      await expect(ask(channel, PIN, state.mainWindow)).rejects.toThrow(
        "Not allowed",
      );
    }
    expect(lock.isLocked()).toBe(true);

    await ask("pin", PIN);
    expect(call(event)).toBe("saved");
  });

  it("holds the page's requests and links until it opens", async () => {
    const { electron, lock, links, ask } = harness();
    lock.holdRequests(electron.session.defaultSession);
    const request =
      electron.session.defaultSession.webRequest.onBeforeRequest.mock
        .calls[0][1];
    lock.start();
    await lock.setPin(PIN);
    const sent = vi.fn();
    links.attach(sent);

    const before = vi.fn();
    request({}, before);
    expect(before).toHaveBeenCalledWith({});

    lock.lock();
    const answers = Array.from({ length: 1001 }, () => vi.fn());
    for (const answer of answers) request({}, answer);
    links.push({ url: "termix://host/1", source: "os-scheme" });
    expect(answers[0]).not.toHaveBeenCalled();
    // A page asking without end is refused in the end, never answered.
    expect(answers[1000]).toHaveBeenCalledWith({ cancel: true });
    expect(sent).not.toHaveBeenCalled();

    await ask("pin", PIN);
    expect(answers[0]).toHaveBeenCalledWith({});
    expect(sent).toHaveBeenCalledOnce();
  });

  it("can't be turned off by a change that was already running", async () => {
    const { lock } = harness();
    lock.start();
    await lock.setPin(PIN);
    const turningOff = lock.turnOff(PIN);
    lock.lock();
    expect(await turningOff).toEqual({ ok: false, reason: "busy" });
    expect(lock.isLocked()).toBe(true);
    expect(lock.settings().on).toBe(true);
  });

  it("quits or goes to the tray when its window is closed", async () => {
    const { electron, state, lockWindow } = await locked();
    const event = { preventDefault: vi.fn() };
    state.tray = { isDestroyed: () => false };
    vi.stubEnv("XDG_CURRENT_DESKTOP", "KDE");
    lockWindow()?.emit("close", event);
    expect(lockWindow()?.visible).toBe(false);
    expect(event.preventDefault).toHaveBeenCalled();
    state.tray = null;
    lockWindow()?.emit("close", event);
    expect(electron.app.quit).toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

describe("the PIN", () => {
  it("opens the app and shows what was open", async () => {
    const { lock, state, lockWindow, ask } = await locked();
    expect(await ask("pin", "0000")).toEqual({ ok: false, reason: "wrong" });
    expect(lock.isLocked()).toBe(true);
    expect(await ask("pin", PIN)).toEqual({ ok: true });
    expect(lock.isLocked()).toBe(false);
    expect(state.mainWindow.visible).toBe(true);
    expect(lockWindow()).toBeUndefined();
  });

  it("makes wrong tries wait longer and longer, also after a restart", async () => {
    const { ask, electron } = await locked();
    for (let n = 0; n < 4; n += 1) {
      expect((await ask("pin", "0000")).reason).toBe("wrong");
    }
    const waits: number[] = [];
    for (let n = 0; n < 6; n += 1) {
      const { waitMs } = await ask("pin", "0000");
      waits.push(waitMs / 1000);
      // The right one has to wait too.
      expect((await ask("pin", PIN)).reason).toBe("wait");
      vi.advanceTimersByTime(waitMs);
    }
    expect(waits).toEqual([30, 60, 300, 900, 3600, 3600]);

    await ask("pin", "0000");
    const again = harness({ electron });
    again.lock.start();
    expect((await again.ask("pin", PIN)).reason).toBe("wait");
    expect((await again.ask("state")).waitMs).toBe(3600_000);
    vi.advanceTimersByTime(3600_000);
    expect((await again.ask("pin", PIN)).ok).toBe(true);
  });

  it("checks one try at a time", async () => {
    const { ask, lock } = await locked();
    const [first, second] = await Promise.all([
      ask("pin", "0000"),
      ask("pin", PIN),
    ]);
    expect([first.reason, second.reason]).toEqual(["wrong", "busy"]);
    expect(lock.isLocked()).toBe(true);
  });

  it("does not wait longer or less when the clock is changed", async () => {
    const { ask } = await locked();
    for (let n = 0; n < 5; n += 1) await ask("pin", "0000");
    vi.setSystemTime(Date.now() - 86_400_000);
    expect((await ask("state")).waitMs).toBe(30_000);
    vi.setSystemTime(Date.now() + 3 * 86_400_000);
    expect((await ask("pin", PIN)).reason).toBe("wait");
  });

  it("is needed to change it or to turn the lock off", async () => {
    const { lock, onTurned, file } = harness();
    lock.start();
    expect(await lock.setPin("123")).toEqual({ ok: false, reason: "bad" });
    expect((await lock.setPin(PIN)).ok).toBe(true);
    expect(onTurned).toHaveBeenCalledOnce();
    expect((await lock.setPin("9999")).reason).toBe("wrong");
    expect((await lock.setPin("9999", PIN)).ok).toBe(true);
    expect((await lock.turnOff(PIN)).reason).toBe("wrong");
    expect(fs.existsSync(file)).toBe(true);
    expect((await lock.turnOff("9999")).ok).toBe(true);
    expect(fs.existsSync(file)).toBe(false);
    expect(lock.lock()).toBe(false);
  });

  it("is never on the disk, sealed or not", async () => {
    const { file, electron } = await locked();
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(saved.sealed).toBe(true);
    expect(electron.safeStorage.encryptString.mock.calls[0][0]).not.toContain(
      PIN,
    );

    const open = fakeElectron();
    open.safeStorage.isEncryptionAvailable.mockReturnValue(false);
    const plain = await locked({ electron: open });
    expect(fs.readFileSync(plain.file, "utf8")).not.toContain(PIN);
    if (process.platform !== "win32") {
      expect(fs.statSync(plain.file).mode & 0o777).toBe(0o600);
    }
  });

  it("stays locked when its file can't be read", async () => {
    const { electron, file } = await locked();
    for (const text of ["not json", "{}", '{"sealed":false,"data":{}}']) {
      fs.writeFileSync(file, text);
      const { lock, ask } = harness({ electron });
      lock.start();
      expect(lock.isLocked()).toBe(true);
      expect((await ask("state")).broken).toBe(true);
      expect((await ask("pin", PIN)).ok).toBe(false);
      expect(lock.isLocked()).toBe(true);
    }
  });
});

describe("Touch ID", () => {
  it("opens the app only when it is on and macOS says yes", async () => {
    const { lock, ask, electron } = harness({ platform: "darwin" });
    electron.systemPreferences.canPromptTouchID.mockReturnValue(true);
    lock.start();
    await lock.setPin(PIN);
    lock.lock();
    expect(await ask("touch-id")).toBe(false);
    expect(electron.systemPreferences.promptTouchID).not.toHaveBeenCalled();

    await ask("pin", PIN);
    lock.choose({ biometrics: true });
    lock.lock();
    expect((await ask("state")).touchId).toBe(true);
    electron.systemPreferences.promptTouchID.mockRejectedValueOnce(new Error());
    expect(await ask("touch-id")).toBe(false);
    expect(lock.isLocked()).toBe(true);
    expect(await ask("touch-id")).toBe(true);
    expect(lock.isLocked()).toBe(false);
  });
});

/** Answers the way Windows Hello does, with a key of its own. */
function windowsHello(origin = ORIGIN, flags = 0x05) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const text = (value: Buffer) => value.toString("base64url");
  const parts = (type: string, challenge: string) => ({
    clientData: Buffer.from(JSON.stringify({ type, challenge, origin })),
    authenticator: Buffer.concat([
      crypto.createHash("sha256").update("app-lock.termix.site").digest(),
      Buffer.from([flags, 0, 0, 0, 1]),
    ]),
  });
  return {
    create(challenge: string) {
      const { clientData, authenticator } = parts("webauthn.create", challenge);
      return {
        id: "aGVsbG8",
        algorithm: -7,
        publicKey: text(publicKey.export({ type: "spki", format: "der" })),
        clientData: text(clientData),
        authenticator: text(authenticator),
      };
    },
    unlock(challenge: string) {
      const { clientData, authenticator } = parts("webauthn.get", challenge);
      const signed = Buffer.concat([
        authenticator,
        crypto.createHash("sha256").update(clientData).digest(),
      ]);
      return {
        clientData: text(clientData),
        authenticator: text(authenticator),
        signature: text(crypto.sign("sha256", signed, privateKey)),
      };
    },
  };
}

describe("Windows Hello", () => {
  async function withHello(hello = windowsHello()) {
    const made = harness({ platform: "win32" });
    made.lock.start();
    await made.lock.setPin(PIN);
    made.lock.choose({ biometrics: true });
    made.lock.lock();
    const { createHello } = await made.ask("pin", PIN);
    // The PIN was right, but the window waits for the key to be made.
    expect(made.lock.isLocked()).toBe(true);
    await made.ask("hello-created", hello.create(createHello.challenge));
    expect(made.lock.isLocked()).toBe(false);
    made.lock.lock();
    return { ...made, hello };
  }

  it("is made after the PIN, then opens the app with a signed answer", async () => {
    const { ask, lock, hello } = await withHello();
    expect((await ask("state")).hello).toBe(true);
    const { challenge } = await ask("hello-ask");
    const answer = hello.unlock(challenge);
    expect(await ask("hello-unlock", answer)).toBe(true);
    expect(lock.isLocked()).toBe(false);

    lock.lock();
    // An old answer is worth nothing, asked for or not.
    expect(await ask("hello-unlock", answer)).toBe(false);
    await ask("hello-ask");
    expect(await ask("hello-unlock", answer)).toBe(false);
    expect(lock.isLocked()).toBe(true);
  });

  it("refuses another key, another page and a person nobody checked", async () => {
    const { ask, lock, hello } = await withHello();
    for (const [other, change] of [
      [windowsHello(), {}],
      [windowsHello("app://termix"), {}],
      [windowsHello(ORIGIN, 0x01), {}],
      [hello, { signature: "AAAA" }],
      [hello, { clientData: "e30" }],
      [hello, { authenticator: "" }],
    ] as const) {
      const { challenge } = await ask("hello-ask");
      const answer = { ...other.unlock(challenge), ...change };
      expect(await ask("hello-unlock", answer)).toBe(false);
    }
    expect(lock.isLocked()).toBe(true);
  });

  it("can't be added without the PIN, and the PIN works without it", async () => {
    const made = harness({ platform: "win32" });
    made.lock.start();
    await made.lock.setPin(PIN);
    made.lock.choose({ biometrics: true });
    made.lock.lock();
    await made.ask("hello-created", windowsHello().create("AAAA"));
    expect(made.lock.isLocked()).toBe(true);
    expect(await made.ask("hello-ask")).toBeNull();

    await made.ask("pin", PIN);
    await made.ask("hello-created", null);
    expect(made.lock.isLocked()).toBe(false);
  });
});

describe("the lock window", () => {
  it("serves only its own page, with no script of anybody else", async () => {
    const page = (url: string) => servePage(new Request(url));
    const index = await page(`${ORIGIN}/`);
    expect(index.status).toBe(200);
    expect(index.headers.get("content-security-policy")).toContain(
      "default-src 'none'",
    );
    for (const url of [
      `${ORIGIN}/preload.js`,
      `${ORIGIN}/../app-lock.cjs`,
      `${ORIGIN}/%2e%2e/main.cjs`,
      "https://example.com/",
    ]) {
      expect((await page(url)).status).toBe(404);
    }
  });

  it("keeps the words and colors the app sent, for the next start", async () => {
    const { lock, electron } = await locked();
    const look = {
      texts: { ...DEFAULT_LOOK.texts, title: "Termix ist gesperrt" },
      colors: { ...DEFAULT_LOOK.colors, background: "rgb(255, 255, 255)" },
    };
    lock.setLook(look);
    const again = harness({ electron });
    again.lock.start();
    expect((await again.ask("state")).look).toEqual(look);
    expect(again.lockWindow()?.options.backgroundColor).toBe(
      "rgb(255, 255, 255)",
    );
  });

  it("has the English words of the app as its own", () => {
    const en = JSON.parse(fs.readFileSync("src/ui/locales/en.json", "utf8"))
      .appLock.screen;
    expect({ ...en, wait: en.wait.replace("{{time}}", "{time}") }).toEqual(
      DEFAULT_LOOK.texts,
    );
  });

  it("starts over by leaving a note and starting the app again", async () => {
    const { ask, electron, lock } = await locked();
    expect(await ask("start-over")).toBe(true);
    expect(electron.app.relaunch).toHaveBeenCalled();
    expect(electron.app.quit).toHaveBeenCalled();
    expect(lock.isLocked()).toBe(true);
    expect(fs.existsSync(path.join(electron.userData, "start-over.json"))).toBe(
      true,
    );
  });
});

describe("what the lock tells the rest of the app", () => {
  it("says when it locks, and can start without asking", async () => {
    const made = harness();
    await made.lock.setPin(PIN);
    const electron = made.electron;
    const onLocked = vi.fn();
    const again = createAppLock({
      electron,
      state: fakeState({ mainWindow: new FakeWindow() }),
      file: made.file,
      dataDir: electron.userData,
      appRoot: "/app",
      desktopSettings: fakeSettings({ closeToTray: true }),
      links: createLinkQueue(),
      onTurned: vi.fn(),
      onLocked,
      log: vi.fn(),
      platform: "linux",
    });
    const windows = FakeWindow.made.length;
    again.start({ quiet: true });
    const action = vi.fn();
    again.whenOpen(action, { quiet: true });
    expect(again.isLocked()).toBe(true);
    expect(onLocked).toHaveBeenCalledWith(true);
    expect(FakeWindow.made).toHaveLength(windows);
    expect(action).not.toHaveBeenCalled();
  });
});
