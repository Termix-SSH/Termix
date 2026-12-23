import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  findLocalShell,
  listLocalShells,
  type ShellHost,
} from "../../plugins/desktop-local/local-shells.js";

function host(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  files: Record<string, string>,
  present: string[] = [],
): ShellHost {
  return {
    platform,
    env,
    exists: (file) => present.includes(file),
    read: (file) => {
      if (!(file in files)) throw new Error("ENOENT");
      return files[file];
    },
  };
}

const userFile = path.join("/data", "local-shells.json");

describe("local shells", () => {
  it("lists PowerShell, WSL and Git Bash on Windows", () => {
    const bash = "C:\\Program Files\\Git\\bin\\bash.exe";
    const list = listLocalShells(
      host("win32", { ProgramFiles: "C:\\Program Files" }, {}, [bash]),
    );
    expect(list.map((shell) => shell.name)).toEqual([
      "PowerShell",
      "WSL",
      "Git Bash",
    ]);
    expect(list[2]).toMatchObject({ file: bash, args: ["--login", "-i"] });
    expect(
      listLocalShells(host("win32", {}, {})).map((shell) => shell.id),
    ).toEqual(["default", "wsl"]);
  });

  it("lists /etc/shells once per name, without the ones that refuse", () => {
    const etc = [
      "# comment",
      "/bin/sh",
      "/bin/bash",
      "/usr/bin/bash",
      "/usr/bin/zsh",
      "/usr/sbin/nologin",
      "/usr/bin/gone",
      "relative",
    ].join("\n");
    const list = listLocalShells(
      host("linux", { SHELL: "/bin/bash" }, { "/etc/shells": etc }, [
        "/bin/sh",
        "/bin/bash",
        "/usr/bin/bash",
        "/usr/bin/zsh",
        "/usr/sbin/nologin",
      ]),
    );
    expect(list.map((shell) => shell.id)).toEqual([
      "default",
      "etc:/bin/sh",
      "etc:/usr/bin/zsh",
    ]);
    expect(list[0].name).toBe("bash");
  });

  it("adds the user's own and skips anything malformed", () => {
    const entry = {
      id: "user:1",
      name: "Nu",
      path: "/opt/nu",
      args: ["-l"],
      cwd: "/srv",
    };
    const stored = JSON.stringify([
      entry,
      { ...entry, id: "default" },
      { ...entry, id: "user:2", path: "nu" },
      { ...entry, id: "user:3", args: [1] },
      null,
    ]);
    const list = listLocalShells(
      host("linux", { ELECTRON_USER_DATA: "/data" }, { [userFile]: stored }),
    );
    expect(list.filter((shell) => shell.custom)).toEqual([
      {
        id: "user:1",
        name: "Nu",
        file: "/opt/nu",
        args: ["-l"],
        cwd: "/srv",
        custom: true,
      },
    ]);
    for (const broken of ["{}", "nope"]) {
      const none = listLocalShells(
        host("linux", { ELECTRON_USER_DATA: "/data" }, { [userFile]: broken }),
      );
      expect(none).toHaveLength(1);
    }
  });

  it("only starts a listed shell, never a path it is handed", () => {
    const machine = host("linux", { SHELL: "/bin/bash" }, {}, ["/bin/bash"]);
    expect(findLocalShell("/tmp/evil", machine).file).toBe("/bin/bash");
    expect(findLocalShell("etc:/tmp/evil", machine).file).toBe("/bin/bash");
    expect(findLocalShell(undefined, machine).id).toBe("default");
  });
});
