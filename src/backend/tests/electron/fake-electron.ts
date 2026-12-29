import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";

/** What the desktop modules ask of Electron, for tests that run without it. */

export class FakeWindow extends EventEmitter {
  static made: FakeWindow[] = [];
  static getAllWindows = () => FakeWindow.made.filter((w) => !w.destroyed);
  static fromWebContents = (contents: unknown) =>
    FakeWindow.made.find((w) => w.webContents === contents) ?? null;

  destroyed = false;
  visible = true;
  minimized = false;
  fullScreen = false;
  webContents = Object.assign(new EventEmitter(), {
    mainFrame: { url: "app://termix/index.html" },
    closeDevTools: vi.fn(),
    session: {
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      webRequest: { onBeforeSendHeaders: vi.fn(), onHeadersReceived: vi.fn() },
      cookies: { get: vi.fn(async () => []), remove: vi.fn(async () => {}) },
    },
    openHandler: null as
      ((details: { url: string; frameName?: string }) => unknown) | null,
    setWindowOpenHandler(handler: (details: { url: string }) => unknown) {
      this.openHandler = handler;
    },
    setUserAgent: vi.fn(),
    openDevTools: vi.fn(),
    reload: vi.fn(),
    send: vi.fn(),
    downloadURL: vi.fn(),
    startDrag: vi.fn(),
  });
  loadURL = vi.fn(async () => {});
  maximize = vi.fn();
  setMenuBarVisibility = vi.fn();
  setTitleBarOverlay = vi.fn();
  setOpacity = vi.fn();
  setFullScreen = vi.fn((on: boolean) => {
    this.fullScreen = on;
    this.emit("leave-full-screen");
  });
  focus = vi.fn();
  destroy = vi.fn(() => {
    this.destroyed = true;
    this.emit("closed");
  });
  show = vi.fn(() => {
    this.visible = true;
    this.emit("show");
  });
  hide = vi.fn(() => {
    this.visible = false;
  });
  restore = vi.fn(() => {
    this.minimized = false;
  });
  isDestroyed = () => this.destroyed;
  isVisible = () => this.visible;
  isMinimized = () => this.minimized;
  isMaximized = () => false;
  isFullScreen = () => this.fullScreen;
  getNormalBounds = () => ({ x: 1, y: 2, width: 900, height: 700 });

  constructor(readonly options: Record<string, unknown> = {}) {
    super();
    FakeWindow.made.push(this);
  }
}

export class FakeTray extends EventEmitter {
  static made: FakeTray[] = [];
  destroyed = false;
  menu: { label: string; click: () => void }[] = [];
  displayBalloon = vi.fn();
  destroy = vi.fn(() => {
    this.destroyed = true;
  });
  setToolTip = vi.fn();
  setContextMenu = vi.fn((menu: never) => {
    this.menu = menu;
  });
  isDestroyed = () => this.destroyed;

  constructor(readonly icon: unknown) {
    super();
    FakeTray.made.push(this);
  }
}

interface FakeImage {
  path: string;
  isEmpty: () => boolean;
  setTemplateImage: ReturnType<typeof vi.fn>;
}

class FakeBackend extends EventEmitter {
  pid = 123;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  postMessage = vi.fn();
  kill = vi.fn();
}

export function fakeElectron(options: { userData?: string } = {}) {
  FakeWindow.made = [];
  FakeTray.made = [];
  const userData =
    options.userData ??
    fs.mkdtempSync(path.join(os.tmpdir(), "termix-desktop-"));
  const images: FakeImage[] = [];
  const backends: FakeBackend[] = [];
  const app = Object.assign(new EventEmitter(), {
    name: "Termix",
    isPackaged: true,
    getVersion: () => "27.1.0",
    getPath: (name: string) => (name === "userData" ? userData : os.tmpdir()),
    setPath: vi.fn(),
    quit: vi.fn(),
    relaunch: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    setAsDefaultProtocolClient: vi.fn(),
    setAppUserModelId: vi.fn(),
    disableHardwareAcceleration: vi.fn(),
    commandLine: {
      appendSwitch: vi.fn(),
      hasSwitch: vi.fn(() => false),
      getSwitchValue: vi.fn(() => ""),
    },
    whenReady: vi.fn(async () => {}),
  });
  const session = {
    webRequest: { onBeforeRequest: vi.fn() },
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    clearCache: vi.fn(async () => {}),
    clearCodeCaches: vi.fn(async () => {}),
    clearAuthCache: vi.fn(async () => {}),
    clearStorageData: vi.fn(async () => {}),
    resolveProxy: vi.fn(async () => "DIRECT"),
    protocol: { handle: vi.fn() },
    cookies: { get: vi.fn(async () => []), remove: vi.fn(async () => {}) },
  };
  return {
    userData,
    images,
    backends,
    app,
    BrowserWindow: FakeWindow,
    Tray: FakeTray,
    Notification: Object.assign(class extends EventEmitter {}, {
      isSupported: () => false,
    }),
    WebContentsView: class {},
    MessageChannelMain: class {},
    Menu: {
      buildFromTemplate: vi.fn((items: unknown) => items),
      setApplicationMenu: vi.fn(),
    },
    nativeImage: {
      createFromPath: vi.fn((file: string) => {
        const image = {
          path: file,
          isEmpty: () => false,
          setTemplateImage: vi.fn(),
        };
        images.push(image);
        return image;
      }),
      createFromBitmap: vi.fn((bitmap: Buffer) => ({ bitmap })),
    },
    ipcMain: { handle: vi.fn(), on: vi.fn() },
    dialog: {
      showMessageBox: vi.fn(async () => ({ response: 0 })),
      showSaveDialog: vi.fn(),
      showOpenDialog: vi.fn(),
      showErrorBox: vi.fn(),
    },
    shell: {
      openExternal: vi.fn(async () => {}),
      openPath: vi.fn(async () => ""),
      trashItem: vi.fn(async () => {}),
      showItemInFolder: vi.fn(),
    },
    clipboard: {
      writeText: vi.fn(),
      readText: vi.fn(() => ""),
      write: vi.fn(async (_items: { data: object }[]) => {}),
    },
    ClipboardItem: class {
      constructor(readonly data: object) {}
    },
    net: { fetch: vi.fn() },
    protocol: { registerSchemesAsPrivileged: vi.fn() },
    screen: {
      getAllDisplays: () => [
        { workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      ],
    },
    session: { defaultSession: session, fromPartition: vi.fn(() => session) },
    safeStorage: {
      isEncryptionAvailable: vi.fn(() => true),
      encryptString: vi.fn((text: string) =>
        Buffer.from([...text].reverse().join("")),
      ),
      decryptString: vi.fn((sealed: Buffer) =>
        [...sealed.toString()].reverse().join(""),
      ),
    },
    globalShortcut: {
      register: vi.fn((_keys: string, _press: () => void) => true),
      unregister: vi.fn(),
    },
    powerMonitor: new EventEmitter(),
    systemPreferences: {
      askForMediaAccess: vi.fn(async () => true),
      canPromptTouchID: vi.fn(() => false),
      promptTouchID: vi.fn(async (_reason: string) => {}),
    },
    utilityProcess: {
      fork: vi.fn(() => {
        const backend = new FakeBackend();
        backends.push(backend);
        return backend;
      }),
    },
  };
}

export type FakeElectron = ReturnType<typeof fakeElectron>;

export function fakeState(patch: Record<string, unknown> = {}) {
  return {
    mainWindow: null as FakeWindow | null,
    popouts: new Set<FakeWindow>(),
    tray: null as FakeTray | null,
    isQuitting: false,
    canOpenWindow: true,
    movingStorage: false,
    backendPort: 30001,
    appLock: null as {
      isLocked: () => boolean;
      show: () => void;
      toggle: () => void;
      lock: () => void;
      settings: () => { on: boolean };
    } | null,
    ...patch,
  };
}

/** desktop-settings.cjs in memory. */
export function fakeSettings(saved: Record<string, unknown> = {}) {
  const settings = { ...saved };
  return {
    getDesktopSettings: vi.fn(() => settings),
    saveDesktopSettings: vi.fn((patch: Record<string, unknown>) => {
      Object.assign(settings, patch);
      return { success: true };
    }),
    rendererSettings: vi.fn((patch: Record<string, unknown>) => patch),
    getPreviousServerUrl: vi.fn((): string | null => null),
  };
}

/** Every electron/ source as one text, for rules no single file owns. */
export function electronSources(): string {
  const dir = path.resolve("electron");
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".cjs"))
    .sort()
    .map((name) => fs.readFileSync(path.join(dir, name), "utf8"))
    .join("\n");
}
