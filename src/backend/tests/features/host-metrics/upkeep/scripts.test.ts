import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkScript,
  followScript,
  forgetScript,
  startScript,
} from "../../../../features/host-metrics/upkeep/posix.js";
import {
  BOOT_SCRIPT,
  powerScript,
  readBootMark,
  restartedSince,
} from "../../../../features/host-metrics/upkeep/power.js";
import {
  parseWindowsCheck,
  windowsFollowScript,
  windowsForgetScript,
  windowsStartScript,
} from "../../../../features/host-metrics/upkeep/windows.js";
import { posixRootScript } from "../../../../hosts/scripts/index.js";

const TOKEN = "0123456789abcdef01234567";
const POSIX = process.platform !== "win32";

const scripts = {
  check: checkScript(),
  start: startScript(TOKEN, false),
  security: startScript(TOKEN, true),
  follow: followScript(TOKEN, 10),
  forget: forgetScript(TOKEN),
  boot: BOOT_SCRIPT,
  restart: powerScript("restart"),
  shutdown: powerScript("shutdown"),
};

describe("the names in a script", () => {
  it.each([
    "",
    "../../etc",
    "0123456789abcdef0123456",
    `${TOKEN}; reboot`,
    `${TOKEN}\n`,
  ])("refuses %j as a token", (token) => {
    expect(() => startScript(token, false)).toThrow("token");
    expect(() => followScript(token, 0)).toThrow("token");
    expect(() => forgetScript(token)).toThrow("token");
    expect(() => windowsStartScript(token, false)).toThrow("token");
    expect(() => windowsFollowScript(token, 0)).toThrow("token");
    expect(() => windowsForgetScript(token)).toThrow("token");
  });

  it("only takes a whole, positive offset", () => {
    expect(followScript(TOKEN, -5.5)).toBe(followScript(TOKEN, 0));
  });
});

describe("what installs the updates", () => {
  it("asks nothing, keeps config files and waits for the lock", () => {
    expect(scripts.start).toContain("DEBIAN_FRONTEND=noninteractive");
    expect(scripts.start).toContain("--force-confold");
    expect(scripts.start).toContain("DPkg::Lock::Timeout=300");
    expect(scripts.start).toContain("dnf -y");
    expect(scripts.start).toContain("pacman -Syu --noconfirm");
  });

  it("never removes unused packages or moves to a new release", () => {
    for (const script of [scripts.start, scripts.security]) {
      expect(script).not.toMatch(
        /autoremove|full-upgrade|do-release-upgrade|system-upgrade/,
      );
    }
  });
});

describe.skipIf(!POSIX)("the scripts in a shell", () => {
  it.each(Object.entries(scripts))("%s is valid sh", (_name, script) => {
    const result = spawnSync("sh", ["-n"], { input: script, encoding: "utf8" });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "upkeep-"));
    mkdirSync(join(dir, "bin"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const tool = (name: string, body: string) => {
    writeFileSync(join(dir, "bin", name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, "bin", name), 0o755);
  };
  /** The script with its folder moved into the test's own. */
  const run = (script: string, input?: string) =>
    spawnSync("sh", ["-c", script.replaceAll("/run/", `${dir}/`)], {
      input,
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}` },
    });

  it("follows the log from where it stopped, and sees the end", () => {
    const folder = join(dir, `termix-update-${TOKEN}`);
    mkdirSync(folder);
    writeFileSync(join(folder, "log"), "first line\nsecond line\n");
    writeFileSync(join(folder, "beat"), "7\n");
    const going = run(followScript(TOKEN, 11)).stdout;
    expect(going).toContain("@@BEAT\n7\n");
    expect(going).toContain("@@NEXT\n23\n");
    expect(going.endsWith("@@LOG\nsecond line\n")).toBe(true);
    expect(going).toContain("@@CODE\n@@NEXT");
    writeFileSync(join(folder, "exit"), "3\n");
    expect(run(followScript(TOKEN, 23)).stdout).toContain("@@CODE\n3\n");
    run(forgetScript(TOKEN));
    expect(readFileSync(join(folder, "log"), "utf8")).toBe("");
  });

  it("says when the folder is gone", () => {
    expect(run(followScript(TOKEN, 0)).stdout).toBe("@@GONE\n1\n");
  });

  it("does not restart while an update still runs there", () => {
    const folder = join(dir, `termix-update-${TOKEN}`);
    mkdirSync(folder);
    writeFileSync(join(folder, "beat"), "7\n");
    for (const name of ["systemctl", "shutdown", "reboot", "poweroff"])
      tool(name, `echo ${name} "$@"`);
    const refused = run(powerScript("restart"));
    expect(refused.status).toBe(1);
    expect(refused.stdout).toContain("SCRIPT_ERR:Updates are still being");
    writeFileSync(join(folder, "exit"), "0\n");
    expect(run(powerScript("restart")).stdout).toMatch(
      /^(systemctl reboot|shutdown -r now)/,
    );
    expect(run(powerScript("shutdown")).stdout).toMatch(
      /^(systemctl poweroff|shutdown -P now)/,
    );
  });

  it("hands the sudo password to sudo on stdin and nowhere else", () => {
    const secret = `p'w"$(x)\\ 1`;
    tool(
      "sudo",
      `for a; do [ "$a" = -n ] && exit 1; done
printf 'argv:%s\\n' "$*"; env | grep -c TERMIX_PW; IFS= read -r p; printf 'stdin:%s\\n' "$p"`,
    );
    tool("id", "echo 1000");
    const { command, stdin } = posixRootScript("echo hi", secret);
    expect(command).not.toContain(secret);
    const result = spawnSync("sh", ["-c", command], {
      input: stdin,
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}` },
    });
    const [argv, inEnv, read] = result.stdout.trimEnd().split("\n");
    expect(argv).toContain("argv:-k -S");
    expect(argv).not.toContain(secret);
    expect(inEnv).toBe("0");
    expect(read).toBe(`stdin:${secret}`);
  });

  it("lets sudo say no when there is no password", () => {
    tool("sudo", 'echo "sudo: a password is required" >&2; exit 1');
    tool("id", "echo 1000");
    const { command, stdin } = posixRootScript("echo hi");
    const result = spawnSync("sh", ["-c", command], {
      input: stdin,
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}` },
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("a password is required");
  });
});

describe("knowing a restart happened", () => {
  it("compares the start id, or the start time with some slack", () => {
    const linux = readBootMark("noise\nid:aaaa:900\n");
    expect(linux).toBe("id:aaaa:900");
    expect(restartedSince("id:aaaa:900", "id:aaaa:900")).toBe(false);
    expect(restartedSince("id:aaaa:900", "id:aaaa:950")).toBe(true);
    expect(restartedSince("at:1000", "at:1003")).toBe(false);
    expect(restartedSince("at:1000", "at:1100")).toBe(true);
    expect(readBootMark("id::\n")).toBeNull();
    expect(readBootMark("at:\n")).toBeNull();
  });
});

describe("reading Windows updates", () => {
  it("lists titles and which ones are for security", () => {
    const list = JSON.stringify([
      { t: "2026-12 Cumulative Update (KB5050000)", s: true },
      { t: "Defender - KB2267602 (Version 1.4)", s: false },
    ]);
    const check = parseWindowsCheck(
      `@@NAME\r\nPC1\r\n@@ADMIN\r\nTrue\r\n@@LIST\r\n${list}\r\n@@END\r\n`,
    );
    expect(check).toMatchObject({ name: "PC1", admin: true, error: null });
    expect(check.packages.map((p) => p.name)).toEqual([
      "2026-12 Cumulative Update (KB5050000)",
      "Defender - KB2267602 (Version 1.4)",
    ]);
    expect(check.packages.map((p) => p.to)).toEqual(["KB5050000", "KB2267602"]);
    expect(check.security).toHaveLength(1);
  });

  it("says when the login is no administrator", () => {
    expect(
      parseWindowsCheck("@@NAME\r\nPC1\r\n@@ADMIN\r\nFalse\r\n@@LIST\r\n[]\r\n")
        .admin,
    ).toBe(false);
  });
});
