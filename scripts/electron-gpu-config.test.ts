import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const gpu = require("../electron/gpu.cjs");

const source = readFileSync(
  new URL("../electron/main.cjs", import.meta.url),
  "utf8",
);
const ast = ts.createSourceFile(
  "main.cjs",
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.JS,
);
const statement = ast.statements.find(
  (s) =>
    ts.isIfStatement(s) &&
    s.thenStatement.getText(ast).includes("app.disableHardwareAcceleration()"),
);

it.each([
  ["linux", undefined, undefined, false],
  ["linux", "1", undefined, true],
  ["linux", "0", undefined, false],
  // On by default on Windows too (#2008).
  ["win32", undefined, undefined, false],
  ["win32", undefined, false, true],
  ["darwin", undefined, true, false],
])(
  "applies the startup GPU policy on %s with opt-out %s and setting %s",
  (platform, value, setting, expected) => {
    const disableHardwareAcceleration = vi.fn();
    const watchGpuCrashes = vi.fn();
    runInNewContext(statement!.getText(ast), {
      process: { platform, env: { ELECTRON_DISABLE_GPU: value } },
      app: { disableHardwareAcceleration },
      desktopSettings: {
        getDesktopSettings: () =>
          setting === undefined ? {} : { hardwareAcceleration: setting },
        saveDesktopSettings: vi.fn(),
      },
      hardwareAccelerationOff: gpu.hardwareAccelerationOff,
      watchGpuCrashes,
      logToFile: () => {},
    });
    expect(disableHardwareAcceleration).toHaveBeenCalledTimes(expected ? 1 : 0);
    expect(watchGpuCrashes).toHaveBeenCalledTimes(expected ? 0 : 1);
  },
);
