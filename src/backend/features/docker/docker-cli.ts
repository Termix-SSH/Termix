import {
  containerCommand as sdkContainerCommand,
  normalizeContainerRuntime,
  shellQuote,
  type ContainerRuntime,
} from "../../hosts/scripts/index.js";
import { ExpiringMap } from "../../utils/expiring-map.js";
import type { FeatureContext } from "../types.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";

/** How Docker commands run on a host. */
type SudoMode = "none" | "password" | "passwordless";

/** The Docker CLI of one host: which binary, and whether through sudo. */
export interface DockerCli {
  runtime: ContainerRuntime;
  /** A full path to the CLI, or null for docker or podman on PATH. */
  path: string | null;
  sudo: SudoMode;
  /** The host's saved sudo password, only in password mode. Never sent back. */
  sudoPassword?: string;
}

/**
 * Non-interactive SSH shells skip ~/.profile, so installers like Homebrew and
 * OrbStack are missing from PATH.
 */
const EXTRA_PATH_DIRS =
  '/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:"$HOME/.orbstack/bin"';

const CLI_PATH_RE = /^\/[A-Za-z0-9._+@/ -]*[A-Za-z0-9._+@-]$/;
const PASSWORD_CACHE_MS = 5 * 60_000;

/**
 * Takes the sudo password from the first stdin line and hands it to sudo -v
 * through a pipe, so the docker commands after it run with sudo -n and never
 * see the password on their own stdin.
 */
export const SUDO_PRELUDE =
  "IFS= read -r TERMIX_PW; printf '%s\\n' \"$TERMIX_PW\" | sudo -S -p '' -v; unset TERMIX_PW; ";
const SUDO_RUN = "sudo -n env ";

function normalizeSudoMode(value: unknown): SudoMode {
  return value === "password" || value === "passwordless" ? value : "none";
}

/** An absolute path with no shell metacharacters, or null. */
export function normalizeCliPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.trim();
  if (!path || !CLI_PATH_RE.test(path)) return null;
  if (path.split("/").some((part) => part === "..")) return null;
  return path;
}

function defaultCli(runtime: ContainerRuntime = "docker"): DockerCli {
  return { runtime, path: null, sudo: "none" };
}

/** The CLI settings of a host, without the sudo password. */
export function cliFromSettings(values: Record<string, unknown>): DockerCli {
  return {
    runtime: normalizeContainerRuntime(values.containerRuntime),
    path: normalizeCliPath(values.dockerPath),
    sudo: normalizeSudoMode(values.dockerSudo),
  };
}

/** Whether the host's saved CLI path was set but refused. */
export function cliPathRefused(values: Record<string, unknown>): boolean {
  return (
    typeof values.dockerPath === "string" &&
    values.dockerPath.trim() !== "" &&
    normalizeCliPath(values.dockerPath) === null
  );
}

/**
 * One docker or podman call. On Windows the runtime is called as is: cmd and
 * PowerShell have no env prefix or sudo.
 */
export function containerCommand(
  cli: DockerCli | ContainerRuntime,
  args: string,
  isWindows = false,
  extraEnv = "",
): string {
  const spec = typeof cli === "string" ? defaultCli(cli) : cli;
  if (isWindows) return sdkContainerCommand(spec.runtime, args, true);
  const bin = spec.path ? shellQuote(spec.path) : spec.runtime;
  const path = `PATH="${EXTRA_PATH_DIRS}:$PATH"`;
  // Podman prints a banner before every compose answer unless told not to.
  const quiet =
    spec.runtime === "podman" && args.startsWith("compose ")
      ? "PODMAN_COMPOSE_WARNING_LOGS=false"
      : "";
  const env = [path, quiet, extraEnv].filter(Boolean).join(" ");
  if (spec.sudo === "none") return `${env} ${bin} ${args}`;
  return `${SUDO_RUN}${env} ${bin} ${args}`;
}

/**
 * The command and first stdin line for an exec. In password mode a command
 * with a sudo call gets the prelude, and the password goes on stdin.
 */
export function prepareExec(
  cli: DockerCli | undefined,
  command: string,
): { command: string; stdin: string | null } {
  if (
    !cli ||
    cli.sudo !== "password" ||
    !cli.sudoPassword ||
    !command.includes(SUDO_RUN)
  ) {
    return { command, stdin: null };
  }
  if (/[\r\n\0]/.test(cli.sudoPassword)) {
    throw new Error("A sudo password can't contain a line break");
  }
  // sudo -v keeps its ticket for this shell. The trailing exit stops the shell
  // from exec'ing the last command, which would give sudo -n another parent.
  return {
    command: `${SUDO_PRELUDE}${command}; exit $?`,
    stdin: `${cli.sudoPassword}\n`,
  };
}

/**
 * The container console. Password mode can't use an SSH pty (the password
 * would echo), so script makes the pty on the host after sudo took it.
 */
export function consoleCommand(
  cli: DockerCli,
  args: string,
  size: { cols: number; rows: number },
  isWindows = false,
): { command: string; pty: boolean; stdin: string | null } {
  if (isWindows || cli.sudo !== "password" || !cli.sudoPassword) {
    const command = containerCommand(cli, args, isWindows);
    return { command, pty: true, stdin: null };
  }
  const cols = Math.max(20, Math.min(500, Math.floor(size.cols) || 80));
  const rows = Math.max(5, Math.min(300, Math.floor(size.rows) || 24));
  const inner = containerCommand({ ...cli, sudo: "none" }, args);
  const run = `sudo -n env script -qfec ${shellQuote(
    `stty rows ${rows} cols ${cols}; ${inner}`,
  )} /dev/null`;
  const prepared = prepareExec(cli, run);
  return { command: prepared.command, pty: false, stdin: prepared.stdin };
}

const passwordCaches = new WeakMap<FeatureContext, ExpiringMap<string>>();

/**
 * The host's sudo password for password mode. resolveHost writes an audit
 * line each call, so the answer is kept for a few minutes per user and host.
 */
export async function sudoPasswordFor(
  ctx: FeatureContext,
  hostId: number,
  host?: SshConnectHost | null,
): Promise<string> {
  if (host) {
    return typeof host.sudoPassword === "string" ? host.sudoPassword : "";
  }
  let cache = passwordCaches.get(ctx);
  if (!cache) {
    cache = new ExpiringMap(PASSWORD_CACHE_MS, 1_000);
    passwordCaches.set(ctx, cache);
  }
  const key = `${ctx.currentActor() ?? ""}:${hostId}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const resolved = await ctx.ssh.resolveHost(hostId).catch(() => null);
  const value =
    typeof resolved?.sudoPassword === "string" ? resolved.sudoPassword : "";
  cache.set(key, value);
  return value;
}
export const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
