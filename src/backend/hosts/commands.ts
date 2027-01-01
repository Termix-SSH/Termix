import type { Client, ClientChannel } from "ssh2";
// Homebrew and OrbStack paths a non-interactive shell misses.
import { EXTRA_PATH_DIRS } from "./scripts/docker.js";
import { shellQuote } from "../../types/shell-quote.js";

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

/**
 * Decodes raw command output. Strict UTF-8 first; when that fails, tries GBK,
 * which is what a Chinese-locale Windows console sends (its bytes are almost
 * never valid UTF-8) and keeps it only when it decodes without replacement
 * characters. Anything else falls back to lossy UTF-8, the old behavior.
 */
export function decodeCommandOutput(buf: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      buf,
    );
  } catch {
    // not valid UTF-8, try the legacy codepage
  }
  try {
    // A Node built with small-ICU has no GBK decoder and throws here.
    const gbk = new TextDecoder("gbk").decode(buf);
    if (!gbk.includes("�")) return gbk;
  } catch {
    // expected - fall through to lossy UTF-8
  }
  return buf.toString("utf8");
}

const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * Runs one non-interactive command over an existing ssh2 client. `stdin` is
 * written to the command and then closed. With `partial`, a command that runs
 * out of time gives what it printed so far and no exit code. With
 * `killOnTimeout` it is also ended on the host, for a command that runs again
 * and again and would pile up there.
 */
export function execCommand(
  client: Client,
  command: string,
  timeoutMs = 30000,
  stdin?: string,
  partial = false,
  killOnTimeout = false,
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stream: ClientChannel | null = null;
    // Chunks are buffered and decoded once on close: a multi-byte character
    // can be split across chunks, and charset detection needs it whole.
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const result = (code: number | null): ExecResult => ({
      stdout: decodeCommandOutput(Buffer.concat(stdout)),
      stderr: decodeCommandOutput(Buffer.concat(stderr)),
      code,
    });

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        if (killOnTimeout) stream?.signal("KILL");
        cleanup();
        if (partial && stdout.length) resolve(result(null));
        else reject(new Error(`Command timeout after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timeout);
      if (stream) {
        try {
          stream.removeAllListeners();
          if (stream.stderr) {
            stream.stderr.removeAllListeners();
          }
          stream.destroy();
        } catch {
          // expected - cleanup errors ignored
        }
      }
    };

    let bytes = 0;
    const tooMuch = (data: Buffer): boolean => {
      bytes += data.length;
      if (settled || bytes <= MAX_OUTPUT_BYTES) return settled;
      settled = true;
      cleanup();
      reject(new Error("The command printed too much"));
      return true;
    };

    client.exec(command, { pty: false }, (err, _stream) => {
      if (err) {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err);
        }
        return;
      }
      // It came after the time ran out, so nobody waits for it anymore.
      if (settled) {
        if (killOnTimeout) _stream.signal("KILL");
        _stream.destroy();
        return;
      }

      stream = _stream;
      stream
        .on("close", (code: number | undefined) => {
          if (!settled) {
            settled = true;
            cleanup();
            resolve(result(typeof code === "number" ? code : null));
          }
        })
        .on("data", (data: Buffer) => {
          if (tooMuch(data)) return;
          stdout.push(data);
        })
        .on("error", (streamErr: Error) => {
          if (!settled) {
            settled = true;
            cleanup();
            reject(streamErr);
          }
        });

      if (stream.stderr) {
        stream.stderr
          .on("data", (data: Buffer) => {
            if (tooMuch(data)) return;
            stderr.push(data);
          })
          .on("error", (stderrErr: Error) => {
            if (!settled) {
              settled = true;
              cleanup();
              reject(stderrErr);
            }
          });
      }

      if (stdin !== undefined) stream.end(stdin);
    });
  });
}

type PackageManager = "apt" | "dnf" | "yum" | "pacman" | null;

interface PlatformInfo {
  hasSystemd: boolean;
  pkg: PackageManager;
  hasCertbot: boolean;
  hasAcmeSh: boolean;
  hasDocker: boolean;
  osPrettyName: string | null;
}

const DOCKER_PROBE =
  `command -v docker >/dev/null 2>&1` +
  ` || [ -S /var/run/docker.sock ]` +
  ` || [ -S "$HOME/.orbstack/run/docker.sock" ]`;

/**
 * Single probe that reports which tooling is available. Each line is
 * "key=value" so the parser is trivial and order-independent.
 */
const PLATFORM_PROBE_COMMAND = [
  `PATH="${EXTRA_PATH_DIRS}:$PATH"`,
  "echo systemd=$(command -v systemctl >/dev/null 2>&1 && echo 1 || echo 0)",
  "echo apt=$(command -v apt-get >/dev/null 2>&1 && echo 1 || echo 0)",
  "echo dnf=$(command -v dnf >/dev/null 2>&1 && echo 1 || echo 0)",
  "echo yum=$(command -v yum >/dev/null 2>&1 && echo 1 || echo 0)",
  "echo pacman=$(command -v pacman >/dev/null 2>&1 && echo 1 || echo 0)",
  "echo certbot=$(command -v certbot >/dev/null 2>&1 && echo 1 || echo 0)",
  'echo acmesh=$( { command -v acme.sh >/dev/null 2>&1 || [ -x "$HOME/.acme.sh/acme.sh" ]; } && echo 1 || echo 0)',
  `echo docker=$(${DOCKER_PROBE} && echo 1 || echo 0)`,
  'echo os=$(. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME")',
].join("; ");

export function parsePlatformProbe(output: string): PlatformInfo {
  const map = new Map<string, string>();
  for (const line of output.split("\n")) {
    const idx = line.indexOf("=");
    if (idx === -1) continue;
    map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
  }
  const on = (k: string) => map.get(k) === "1";

  // Prefer dnf over yum when both exist (dnf is the modern front-end).
  let pkg: PackageManager = null;
  if (on("apt")) pkg = "apt";
  else if (on("dnf")) pkg = "dnf";
  else if (on("yum")) pkg = "yum";
  else if (on("pacman")) pkg = "pacman";

  const os = map.get("os");
  return {
    hasSystemd: on("systemd"),
    pkg,
    hasCertbot: on("certbot"),
    hasAcmeSh: on("acmesh"),
    hasDocker: on("docker"),
    osPrettyName: os && os.length > 0 ? os : null,
  };
}

export async function detectPlatform(client: Client): Promise<PlatformInfo> {
  const { stdout } = await execCommand(client, PLATFORM_PROBE_COMMAND, 15000);
  return parsePlatformProbe(stdout);
}

export type HostPlatform = "darwin" | "linux" | "windows" | "other";

// Windows OpenSSH's default shell is usually cmd.exe (occasionally
// PowerShell), so scripts are sent base64-encoded via -EncodedCommand -
// that avoids every cmd.exe quoting/escaping pitfall entirely, since the
// argument ends up being plain alphanumeric text with no shell metacharacters.
export function powerShellCommand(script: string): string {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return `powershell -NoProfile -NonInteractive -EncodedCommand ${encoded}`;
}

/** cmd.exe takes a command line of about 8000 characters. */
const MAX_COMMAND_LINE = 8000;
/**
 * PowerShell reads stdin into $input on its own, so a second read of
 * [Console]::In races it and can wait forever.
 */
const FROM_STDIN = '& ([ScriptBlock]::Create((@($input) -join "`n")))';

/**
 * A script too long for the command line is sent on stdin, and should be
 * ASCII. With `partial`, one that runs out of time gives what it printed.
 */
export function execPowerShell(
  client: Client,
  script: string,
  timeoutMs = 30000,
  partial = false,
): Promise<ExecResult> {
  const command = powerShellCommand(script);
  if (command.length <= MAX_COMMAND_LINE) {
    return execCommand(client, command, timeoutMs, undefined, partial);
  }
  return execCommand(
    client,
    powerShellCommand(FROM_STDIN),
    timeoutMs,
    script,
    partial,
  );
}

export async function detectHostPlatform(
  client: Client,
): Promise<HostPlatform> {
  try {
    const { stdout, code } = await execCommand(client, "uname -s", 10000);
    const kernel = stdout.trim().toLowerCase();
    if (kernel === "darwin") return "darwin";
    if (kernel === "linux") return "linux";
    // Git and Cygwin put a uname on Windows servers too.
    const windows = /^(mingw|msys|cygwin)/.test(kernel);
    if (code === 0 && kernel && !windows) return "other";
  } catch {
    // expected on hosts with no POSIX shell (e.g. Windows via cmd.exe)
  }

  try {
    const { stdout } = await execPowerShell(client, "'WIN_OK'", 10000);
    if (stdout.includes("WIN_OK")) return "windows";
  } catch {
    // expected on hosts with no PowerShell available
  }

  return "other";
}

interface UpgradablePackage {
  name: string;
  currentVersion?: string;
  newVersion?: string;
}

export function buildListUpgradableCommand(pkg: PackageManager): string | null {
  switch (pkg) {
    case "apt":
      return "apt list --upgradable 2>/dev/null | tail -n +2";
    case "dnf":
      return "dnf -q check-update 2>/dev/null || true";
    case "yum":
      return "yum -q check-update 2>/dev/null || true";
    case "pacman":
      return "pacman -Qu 2>/dev/null || true";
    default:
      return null;
  }
}

export function parseUpgradable(
  pkg: PackageManager,
  output: string,
): UpgradablePackage[] {
  const out: UpgradablePackage[] = [];
  const lines = output
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (pkg === "apt") {
    for (const line of lines) {
      // name/suite newver arch [upgradable from: oldver]
      const m = line.match(
        /^([^/\s]+)\/\S+\s+(\S+)\s+\S+(?:\s+\[upgradable from:\s+(\S+)\])?/,
      );
      if (m) out.push({ name: m[1], newVersion: m[2], currentVersion: m[3] });
    }
  } else if (pkg === "dnf" || pkg === "yum") {
    for (const line of lines) {
      if (/^(Last metadata|Obsoleting|Security:)/i.test(line)) continue;
      const m = line.match(/^(\S+)\s+(\S+)\s+\S+$/);
      if (m && m[1].includes(".")) out.push({ name: m[1], newVersion: m[2] });
    }
  } else if (pkg === "pacman") {
    for (const line of lines) {
      const m = line.match(/^(\S+)\s+(\S+)\s+->\s+(\S+)$/);
      if (m) out.push({ name: m[1], currentVersion: m[2], newVersion: m[3] });
    }
  }
  return out;
}

type PackageAction = "upgrade-all" | "install" | "upgrade";

export function buildPackageActionCommand(
  pkg: PackageManager,
  action: PackageAction,
  name?: string,
): string | null {
  const target = name ? ` ${name}` : "";
  switch (pkg) {
    case "apt":
      if (action === "upgrade-all")
        return "DEBIAN_FRONTEND=noninteractive apt-get -y upgrade";
      return `DEBIAN_FRONTEND=noninteractive apt-get -y install${target}`;
    case "dnf":
      return action === "upgrade-all"
        ? "dnf -y upgrade"
        : `dnf -y install${target}`;
    case "yum":
      return action === "upgrade-all"
        ? "yum -y update"
        : `yum -y install${target}`;
    case "pacman":
      return action === "upgrade-all"
        ? "pacman -Syu --noconfirm"
        : `pacman -S --noconfirm${target}`;
    default:
      return null;
  }
}

export function buildPackageRemoveCommand(
  pkg: PackageManager,
  name: string,
): string | null {
  switch (pkg) {
    case "apt":
      return `DEBIAN_FRONTEND=noninteractive apt-get -y remove ${name}`;
    case "dnf":
      return `dnf -y remove ${name}`;
    case "yum":
      return `yum -y remove ${name}`;
    case "pacman":
      return `pacman -R --noconfirm ${name}`;
    default:
      return null;
  }
}

const PACKAGE_RE = /^[A-Za-z0-9][A-Za-z0-9.+_-]*$/;

export function isValidPackageName(pkg: unknown): pkg is string {
  return typeof pkg === "string" && pkg.length <= 128 && PACKAGE_RE.test(pkg);
}

type ElevationErrorCode = "SUDO_REQUIRED" | "SUDO_FAILED" | "NOT_SUDOER";

export class ElevationError extends Error {
  code: ElevationErrorCode;
  constructor(code: ElevationErrorCode, message: string) {
    super(message);
    this.name = "ElevationError";
    this.code = code;
  }
}

interface ElevatedResult {
  stdout: string;
  stderr: string;
  code: number | null;
  usedSudo: boolean;
}

const PERMISSION_DENIED = [
  "permission denied",
  "operation not permitted",
  "must be run as root",
  "must be superuser",
  "you need to be root",
  "are you root",
  "access denied",
];

/**
 * Phrases sudo itself prints to STDERR when authentication or authorization
 * fails. Matched only against sudo's own stderr (never command output), so a
 * command that happens to print "permission denied" on stdout is not mistaken
 * for a sudo failure.
 */
const SUDO_AUTH_FAILED = [
  "incorrect password",
  "a password is required",
  "a terminal is required",
  "no tty present",
  "sorry, try again",
  "no password was provided",
  "1 incorrect password attempt",
];

const SUDO_NOT_SUDOER = [
  "is not in the sudoers file",
  "not allowed to run sudo",
  "not allowed to execute",
];

/**
 * Marker printed only after sudo has successfully authenticated and started
 * the inner shell. Its presence on stdout is the authoritative "elevation
 * worked" signal; its absence (together with sudo stderr) means auth failed.
 */
const SUDO_OK_MARKER = "__TX_SUDO_OK__";
const SUDO_OK_LINE_RE = new RegExp(`^${SUDO_OK_MARKER}\\r?\\n?`);

/**
 * Build the elevated command. The password is never in it: the command reads
 * one line from stdin with a shell builtin and pipes it to sudo, so send
 * `sudoStdin(password)` as the command's stdin.
 *
 *   sh -c 'IFS= read -r P; printf ... "$P" | sudo -k -S -p "" sh -c "echo __TX_SUDO_OK__; <command>"'
 *
 * `-p ''` suppresses the prompt. stderr is NOT merged into stdout, so the
 * command's own output stays clean and sudo's auth errors stay on stderr. The
 * marker is echoed by the inner shell once sudo authenticates, letting us
 * tell a genuine auth failure from command output that merely contains scary
 * words.
 */
export function buildSudoCommand(command: string): string {
  const inner = shellQuote(`echo ${SUDO_OK_MARKER}; ${command}`);
  const script = `IFS= read -r P; printf '%s\\n' "$P" | sudo -k -S -p '' sh -c ${inner}`;
  return `sh -c ${shellQuote(script)}`;
}

/** The stdin for a buildSudoCommand command. */
export function sudoStdin(sudoPassword: string): string {
  if (/[\r\n\0]/.test(sudoPassword)) {
    throw new ElevationError(
      "SUDO_FAILED",
      "A sudo password can't contain a line break.",
    );
  }
  return `${sudoPassword}\n`;
}

function includesAny(text: string, needles: string[]): boolean {
  const lower = text.toLowerCase();
  return needles.some((n) => lower.includes(n));
}

function looksLikePermissionDenied(text: string): boolean {
  return includesAny(text, PERMISSION_DENIED);
}

/** Strip the success marker line from the front of stdout. */
function stripMarker(stdout: string): string {
  return stdout.replace(SUDO_OK_LINE_RE, "");
}

/**
 * Run a command on a client, elevating with the host's stored sudo password
 * only when needed (or when forced). Throws a typed `ElevationError` when
 * elevation is required but unavailable/incorrect.
 */
export async function execElevated(
  client: Client,
  command: string,
  sudoPassword: string | undefined,
  opts: { forceSudo?: boolean; timeoutMs?: number } = {},
): Promise<ElevatedResult> {
  const timeoutMs = opts.timeoutMs ?? 30000;

  if (!opts.forceSudo) {
    const direct = await execCommand(client, command, timeoutMs);
    if (direct.code === 0) {
      return { ...direct, usedSudo: false };
    }
    // Only escalate when the failure looks like a privilege problem. A
    // permission-denied phrase on stderr (not arbitrary stdout) is the signal.
    if (!looksLikePermissionDenied(direct.stderr)) {
      return { ...direct, usedSudo: false };
    }
    if (!sudoPassword) {
      throw new ElevationError(
        "SUDO_REQUIRED",
        "This action requires elevated privileges. Set a sudo password for this host to continue.",
      );
    }
  } else if (!sudoPassword) {
    throw new ElevationError(
      "SUDO_REQUIRED",
      "This action requires elevated privileges. Set a sudo password for this host to continue.",
    );
  }

  const result = await execCommand(
    client,
    buildSudoCommand(command),
    timeoutMs,
    sudoStdin(sudoPassword as string),
  );
  const authenticated = result.stdout.includes(SUDO_OK_MARKER);

  if (!authenticated) {
    // Elevation never started: diagnose from sudo's stderr only.
    const notSudoer = includesAny(result.stderr, SUDO_NOT_SUDOER);
    const authFailed = includesAny(result.stderr, SUDO_AUTH_FAILED);
    if (notSudoer) {
      throw new ElevationError(
        "NOT_SUDOER",
        "The connected user is not permitted to use sudo on this host.",
      );
    }
    if (authFailed) {
      throw new ElevationError(
        "SUDO_FAILED",
        "Elevation failed. Check the host's sudo password.",
      );
    }
    // No marker and no recognizable sudo error: treat as a generic failure
    // but keep the original output so the caller can surface it.
    throw new ElevationError(
      "SUDO_FAILED",
      "Elevation failed. Check the host's sudo password.",
    );
  }

  return {
    stdout: stripMarker(result.stdout),
    stderr: result.stderr,
    code: result.code,
    usedSudo: true,
  };
}
