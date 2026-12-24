import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { createLinkSchemes, withoutHandler } =
  require("../../../../electron/link-schemes.cjs") as typeof import("../../../../electron/link-schemes.cjs");

const platform = process.platform;
let dir: string;
let settings: Record<string, unknown>;

/** An xdg-mime that keeps one default in a file. */
function fakeXdg(current: string) {
  const state = path.join(dir, "default");
  fs.writeFileSync(state, current);
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, "xdg-mime"),
    `#!/bin/sh\nif [ "$1" = query ]; then cat "${state}"; else printf %s "$2" > "${state}"; fi\n`,
    { mode: 0o755 },
  );
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  return state;
}

function setup(state?: string) {
  const app = {
    setAsDefaultProtocolClient: vi.fn(() => {
      if (state) fs.writeFileSync(state, "termix.desktop");
      return true;
    }),
    removeAsDefaultProtocolClient: vi.fn(() => true),
  };
  const log = vi.fn();
  const schemes = createLinkSchemes({
    app: app as never,
    desktopSettings: { getDesktopSettings: () => settings } as never,
    settingsFile: path.join(dir, "link-handlers.json"),
    log,
  });
  return { app, log, schemes };
}

function onPlatform(name: string) {
  Object.defineProperty(process, "platform", { value: name });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-schemes-"));
  settings = {};
  vi.stubEnv("FLATPAK_ID", "");
  vi.stubEnv("SNAP", "");
  vi.stubEnv("XDG_CONFIG_HOME", dir);
});
afterEach(() => {
  onPlatform(platform);
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("links Termix opens", () => {
  it("opens none until one is turned on", () => {
    const { schemes } = setup();
    expect(schemes.opens("ssh")).toBe(false);
    settings = { openSshLinks: true };
    expect(schemes.opens("ssh")).toBe(true);
    expect(schemes.opens("rdp")).toBe(false);
  });

  it("changes only the kinds that were changed", async () => {
    onPlatform("win32");
    const { app, schemes } = setup();
    expect(await schemes.apply({ closeToTray: true })).toEqual({
      pickInSystem: false,
    });
    expect(app.setAsDefaultProtocolClient).not.toHaveBeenCalled();
    await schemes.apply({ openSshLinks: true, openVncLinks: false });
    expect(app.setAsDefaultProtocolClient).toHaveBeenCalledExactlyOnceWith(
      "ssh",
    );
    expect(app.removeAsDefaultProtocolClient).toHaveBeenCalledExactlyOnceWith(
      "vnc",
    );
  });

  it("says when the person has to pick Termix in the system", async () => {
    onPlatform("win32");
    const { app, log, schemes } = setup();
    app.setAsDefaultProtocolClient.mockReturnValue(false);
    expect(await schemes.apply({ openSshLinks: true })).toEqual({
      pickInSystem: true,
    });
    app.setAsDefaultProtocolClient.mockImplementation(() => {
      throw new Error("denied");
    });
    expect(await schemes.apply({ openSshLinks: true })).toEqual({
      pickInSystem: true,
    });
    expect(log).toHaveBeenCalledOnce();
    vi.stubEnv("FLATPAK_ID", "com.karmaa.termix");
    app.setAsDefaultProtocolClient.mockClear();
    expect(await schemes.apply({ openRdpLinks: true })).toEqual({
      pickInSystem: true,
    });
    expect(app.setAsDefaultProtocolClient).not.toHaveBeenCalled();
  });

  it.skipIf(platform === "win32")(
    "gives links back to the app that had them on Linux",
    async () => {
      onPlatform("linux");
      const state = fakeXdg("putty.desktop");
      const { schemes } = setup(state);
      await schemes.apply({ openSshLinks: true });
      expect(fs.readFileSync(state, "utf8")).toBe("termix.desktop");
      await schemes.apply({ openSshLinks: false });
      expect(fs.readFileSync(state, "utf8")).toBe("putty.desktop");
    },
  );

  it.skipIf(platform === "win32")(
    "takes itself out when no app had them before",
    async () => {
      onPlatform("linux");
      const list = path.join(dir, "mimeapps.list");
      const { schemes } = setup(fakeXdg(""));
      await schemes.apply({ openSshLinks: true });
      fs.writeFileSync(
        list,
        "[Default Applications]\nx-scheme-handler/ssh=termix.desktop\ntext/plain=vim.desktop\n",
      );
      await schemes.apply({ openSshLinks: false });
      expect(fs.readFileSync(list, "utf8")).toBe(
        "[Default Applications]\ntext/plain=vim.desktop\n",
      );
    },
  );

  it("leaves other apps in the list", () => {
    expect(
      withoutHandler(
        "x-scheme-handler/ssh=termix.desktop;putty.desktop;",
        "x-scheme-handler/ssh",
        "termix.desktop",
      ),
    ).toBe("x-scheme-handler/ssh=putty.desktop;");
  });
});
