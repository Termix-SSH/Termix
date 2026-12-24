/**
 * The shells the desktop app's own terminal can start. A caller only ever
 * names one by id: the ones found on this machine, or ones the user added in
 * the app, which Electron main alone writes (electron/local-shells.cjs).
 */

import fs from "node:fs";
import path from "node:path";

export interface LocalShell {
  id: string;
  name: string;
  file: string;
  args: string[];
  cwd?: string;
  /** Added by the user. */
  custom?: boolean;
}

/** What shell lists and paths depend on, so tests can stand in a machine. */
export interface ShellHost {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  exists: (file: string) => boolean;
  read: (file: string) => string;
}

function thisHost(): ShellHost {
  return {
    platform: process.platform,
    env: process.env,
    exists: fs.existsSync,
    read: (file) => fs.readFileSync(file, "utf8"),
  };
}

export function resolveLocalShell(
  platform: NodeJS.Platform,
  requestedShell?: string,
  env: NodeJS.ProcessEnv = process.env,
  exists: (file: string) => boolean = fs.existsSync,
): { file: string; args: string[] } {
  if (platform === "win32") {
    if (requestedShell === "wsl") return { file: "wsl.exe", args: [] };
    return {
      file: env.TERMIX_LOCAL_SHELL || "powershell.exe",
      args: ["-NoLogo"],
    };
  }

  // A SHELL left pointing at an uninstalled shell makes the spawn fail.
  const fallbacks =
    platform === "darwin"
      ? ["/bin/zsh", "/bin/bash", "/bin/sh"]
      : ["/bin/bash", "/bin/sh"];
  const usable = (file?: string): file is string =>
    !!file && (!path.isAbsolute(file) || exists(file));
  const file =
    [env.TERMIX_LOCAL_SHELL, env.SHELL, ...fallbacks].find(usable) ||
    fallbacks[0];
  return { file, args: ["-l"] };
}

function shellName(file: string): string {
  const base = file.replace(/^.*[\\/]/, "").replace(/\.exe$/i, "");
  return /^powershell$/i.test(base) ? "PowerShell" : base;
}

function gitBash(host: ShellHost): LocalShell | null {
  const { env } = host;
  const folders = [
    env.ProgramFiles,
    env["ProgramFiles(x86)"],
    env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, "Programs"),
  ];
  for (const folder of folders) {
    if (!folder) continue;
    const file = path.win32.join(folder, "Git", "bin", "bash.exe");
    if (host.exists(file)) {
      return {
        id: "gitbash",
        name: "Git Bash",
        file,
        args: ["--login", "-i"],
      };
    }
  }
  return null;
}

// Listed in /etc/shells to refuse a login, not to give one.
const NOT_SHELLS = new Set(["nologin", "false", "git-shell"]);

function etcShells(host: ShellHost, taken: Set<string>): LocalShell[] {
  let text: string;
  try {
    text = host.read("/etc/shells");
  } catch {
    return [];
  }
  const found: LocalShell[] = [];
  for (const line of text.split("\n")) {
    const file = line.trim();
    if (!file.startsWith("/") || !host.exists(file)) continue;
    const name = path.posix.basename(file);
    // /bin/bash and /usr/bin/bash are one choice.
    if (NOT_SHELLS.has(name) || taken.has(name)) continue;
    taken.add(name);
    found.push({ id: `etc:${file}`, name, file, args: ["-l"] });
  }
  return found;
}

function addedShells(host: ShellHost): LocalShell[] {
  const dir = host.env.ELECTRON_USER_DATA;
  if (!dir) return [];
  let list: unknown;
  try {
    list = JSON.parse(host.read(path.join(dir, "local-shells.json")));
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry): LocalShell[] => {
    const shell = (entry ?? {}) as Record<string, unknown>;
    if (
      typeof shell.id !== "string" ||
      !/^user:[\w-]+$/.test(shell.id) ||
      typeof shell.name !== "string" ||
      typeof shell.path !== "string" ||
      !(
        path.posix.isAbsolute(shell.path) || path.win32.isAbsolute(shell.path)
      ) ||
      !Array.isArray(shell.args) ||
      !shell.args.every((arg) => typeof arg === "string")
    ) {
      return [];
    }
    return [
      {
        id: shell.id,
        name: shell.name,
        file: shell.path,
        args: shell.args as string[],
        ...(typeof shell.cwd === "string" ? { cwd: shell.cwd } : {}),
        custom: true,
      },
    ];
  });
}

/** The default shell first, then what this machine has, then added ones. */
export function listLocalShells(host: ShellHost = thisHost()): LocalShell[] {
  const fallback = resolveLocalShell(
    host.platform,
    undefined,
    host.env,
    host.exists,
  );
  const first: LocalShell = {
    id: "default",
    name: shellName(fallback.file),
    ...fallback,
  };
  const found: LocalShell[] = [];
  if (host.platform === "win32") {
    found.push({ id: "wsl", name: "WSL", file: "wsl.exe", args: [] });
    const bash = gitBash(host);
    if (bash) found.push(bash);
  } else {
    found.push(...etcShells(host, new Set([shellName(fallback.file)])));
  }
  return [first, ...found, ...addedShells(host)];
}

/** The listed shell with this id, or the default. Never anything else. */
export function findLocalShell(
  id: string | undefined,
  host: ShellHost = thisHost(),
): LocalShell {
  const list = listLocalShells(host);
  return list.find((shell) => shell.id === id) ?? list[0];
}
