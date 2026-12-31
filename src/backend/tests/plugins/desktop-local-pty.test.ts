import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  repairSpawnHelpers,
  sanitizeChildEnv,
  skipConsoleListFork,
} from "../../plugins/desktop-local/local-pty.js";
import { resolveLocalShell } from "../../plugins/desktop-local/local-shells.js";

describe("resolveLocalShell", () => {
  it("starts the default WSL distribution without PowerShell arguments", () => {
    expect(resolveLocalShell("win32", "wsl", {})).toEqual({
      file: "wsl.exe",
      args: [],
    });
  });

  it("keeps PowerShell as the default Windows shell", () => {
    expect(resolveLocalShell("win32", "default", {})).toEqual({
      file: "powershell.exe",
      args: ["-NoLogo"],
    });
  });

  it("preserves the configured shell on non-Windows platforms", () => {
    expect(
      resolveLocalShell("linux", "wsl", { SHELL: "/bin/fish" }, () => true),
    ).toEqual({
      file: "/bin/fish",
      args: ["-l"],
    });
  });

  it("skips a configured shell that is not installed", () => {
    const installed = new Set(["/bin/bash", "/bin/zsh"]);
    expect(
      resolveLocalShell(
        "darwin",
        undefined,
        { SHELL: "/opt/homebrew/bin/fish" },
        (file) => installed.has(file),
      ).file,
    ).toBe("/bin/zsh");
  });
});

describe("repairSpawnHelpers", () => {
  it("restores the execute bit in the unpacked copy only when it is missing", () => {
    const modes = new Map<string, number>();
    const chmods: Array<[string, number]> = [];
    const fsImpl = {
      statSync: (file: string) => {
        const mode = modes.get(file);
        if (mode === undefined) throw new Error("ENOENT");
        return { mode };
      },
      chmodSync: (file: string, mode: number) => {
        chmods.push([file, mode]);
      },
    };
    const dir =
      "/Applications/Termix.app/Contents/Resources/app.asar/node_modules/node-pty";
    const unpacked = dir.replace("app.asar", "app.asar.unpacked");
    const release = `${unpacked}/build/Release/spawn-helper`;
    modes.set(release.split("/").join(path.sep), 0o644);
    modes.set(release, 0o644);
    expect(repairSpawnHelpers(dir, fsImpl as never)).toBe(1);
    expect(chmods[0][1] & 0o111).not.toBe(0);
    expect(chmods[0][0]).toContain("app.asar.unpacked");
  });

  it.each(["app-arm64.asar", "app-x64.asar"])(
    "repairs the helper in the unpacked copy of a universal build's %s",
    (asar) => {
      const chmods: string[] = [];
      const fsImpl = {
        statSync: () => ({ mode: 0o644 }),
        chmodSync: (file: string) => {
          chmods.push(file.split(path.sep).join("/"));
        },
      };
      const dir = `/Applications/Termix.app/Contents/Resources/${asar}/node_modules/node-pty`;
      repairSpawnHelpers(dir, fsImpl as never);
      expect(chmods[0]).toContain(`/${asar}.unpacked/node_modules/node-pty/`);
    },
  );
});

describe("sanitizeChildEnv", () => {
  it("strips backend secrets and internal database/launcher variables while keeping shell env", () => {
    const clean = sanitizeChildEnv({
      PATH: "/usr/bin:/bin",
      HOME: "/home/kei",
      SHELL: "/bin/zsh",
      LANG: "en_US.UTF-8",
      UNDEFINED_VAR: undefined,
      JWT_SECRET: "a".repeat(64),
      JWT_SECRET_FILE: "/run/secrets/jwt",
      DATABASE_KEY: "b".repeat(64),
      DATABASE_KEY_PREVIOUS: "c".repeat(64),
      DATABASE_KEY_PREVIOUS_FILE: "/run/secrets/db-prev",
      ENCRYPTION_KEY: "d".repeat(64),
      ENCRYPTION_KEY_FILE: "/run/secrets/enc",
      INTERNAL_AUTH_TOKEN: "e".repeat(64),
      OIDC_SYSTEM_SECRET: "oidc-secret",
      WEBAUTHN_SYSTEM_SECRET: "webauthn-secret",
      DB_FILE_KEY: "db-file-key",
      DATABASE_URL: "postgres://user:pass@localhost/termix",
      DATA_DIR: "/var/lib/termix",
      TERMIX_PLUGIN_LAUNCHER: "1",
      // Case-insensitive match for Windows environments.
      jwt_secret: "f".repeat(64),
      Database_Url: "sqlite:///tmp/test.db",
    });

    expect(clean).toEqual({
      PATH: "/usr/bin:/bin",
      HOME: "/home/kei",
      SHELL: "/bin/zsh",
      LANG: "en_US.UTF-8",
    });
  });
});

describe("skipConsoleListFork", () => {
  const agent = () => ({
    _innerPid: 4242,
    _getConsoleProcessList: () => {
      throw new Error("child_process.fork() is not supported");
    },
  });

  it("closes a desktop shell without forking a helper", async () => {
    const child = { _agent: agent() };
    skipConsoleListFork(child, true);
    await expect(child._agent._getConsoleProcessList()).resolves.toEqual([
      4242,
    ]);
  });

  it("leaves node-pty alone outside the desktop app and off Windows", () => {
    const child = { _agent: agent() };
    const original = child._agent._getConsoleProcessList;
    skipConsoleListFork(child, false);
    expect(child._agent._getConsoleProcessList).toBe(original);
    expect(() => skipConsoleListFork({ pid: 1 }, true)).not.toThrow();
  });
});
