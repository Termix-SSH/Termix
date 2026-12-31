import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeElectron, fakeSettings } from "./fake-electron";

const { applyStartupSwitches } = createRequire(import.meta.url)(
  "../../../../electron/startup-switches.cjs",
);

function apply(
  platform: string,
  env: Record<string, string | undefined> = {},
  settings: Record<string, unknown> = {},
) {
  const { app } = fakeElectron();
  const desktopSettings = fakeSettings(settings);
  applyStartupSwitches({ app, desktopSettings, log: vi.fn(), platform, env });
  const switches = app.commandLine.appendSwitch.mock.calls.map(([name]) =>
    String(name),
  );
  return { app, switches };
}

afterEach(() => vi.unstubAllEnvs());

describe("startup switches", () => {
  it.each([
    ["linux", undefined, undefined, false],
    ["linux", "1", undefined, true],
    ["linux", "0", undefined, false],
    // On by default on Windows too (#2008).
    ["win32", undefined, undefined, false],
    ["win32", undefined, false, true],
    ["darwin", undefined, true, false],
  ])(
    "applies the GPU policy on %s with opt-out %s and setting %s",
    (platform, value, setting, off) => {
      const { app } = apply(
        platform,
        { ELECTRON_DISABLE_GPU: value },
        setting === undefined ? {} : { hardwareAcceleration: setting },
      );
      expect(app.disableHardwareAcceleration).toHaveBeenCalledTimes(
        off ? 1 : 0,
      );
      // Otherwise it watches for GPU crashes.
      expect(app.listenerCount("child-process-gone")).toBe(off ? 0 : 1);
    },
  );

  it("never puts a value in a switch's name, where Chromium ignores it", () => {
    for (const platform of ["linux", "win32"]) {
      const { switches } = apply(platform, { GDK_SCALE: "2" });
      expect(switches.filter((name) => name.includes("="))).toEqual([]);
    }
  });

  it("turns certificate checks off only in insecure mode", () => {
    vi.stubEnv("ENABLE_INSECURE_MODE", "");
    expect(apply("linux").switches).not.toContain(
      "--ignore-certificate-errors",
    );
    vi.stubEnv("ENABLE_INSECURE_MODE", "1");
    expect(apply("linux").switches).toContain("--ignore-certificate-errors");
  });
});
