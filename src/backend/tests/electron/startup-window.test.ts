import { EventEmitter } from "node:events";
import fs from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

const main = fs.readFileSync(
  new URL("../../../../electron/main.cjs", import.meta.url),
  "utf8",
);

function between(from: string, to: string) {
  const start = main.indexOf(from);
  const end = main.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`main.cjs changed near ${from}`);
  return main.slice(start, end);
}

// createWindow up to where it builds the window, which opened() stands for.
const createWindowStart = `${between(
  "function createWindow() {",
  "  const appVersion",
)}  opened();\n}`;
const startupOpensWindow = between(
  "  canOpenWindow = true;",
  "  startAppUpdater();",
);
const activate = between('app.on("activate"', 'app.on("before-quit"');

function harness() {
  const app = new EventEmitter();
  const context = vm.createContext({
    app,
    BrowserWindow: { getAllWindows: () => [] },
    mainWindow: null,
    createTray: vi.fn(),
    opened: vi.fn(),
  });
  vm.runInContext(
    between("let canOpenWindow", "\n// Hidden windows open and close"),
    context,
  );
  vm.runInContext(createWindowStart, context);
  vm.runInContext(activate, context);
  return { app, context };
}

describe("desktop main window during startup", () => {
  it("opens no window when the Dock icon is clicked while the backend starts", () => {
    const { app, context } = harness();
    app.emit("activate");
    expect(context.opened).not.toHaveBeenCalled();
  });

  it("opens the window from startup, and from the Dock icon after that", () => {
    const { app, context } = harness();
    vm.runInContext(startupOpensWindow, context);
    expect(context.opened).toHaveBeenCalledOnce();
    app.emit("activate");
    expect(context.opened).toHaveBeenCalledTimes(2);
  });

  it("opens the window while the backend is still starting", () => {
    const startup = between("app.whenReady()", "  createWindow();\n");
    expect(startup).toContain("startBackendServer()");
    expect(startup).not.toMatch(/await\s+startBackendServer/);
  });
});
