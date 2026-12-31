/**
 * How a script reaches the host: the command line runs a shell that reads
 * the script from stdin (`bash -s`), so names and values in a script are
 * never parsed out of argv.
 */
import { randomBytes } from "node:crypto";
import { shellQuote, toBase64 } from "./text.js";

// systemctl and friends often live in sbin, which a normal login skips.
// TZ=UTC so tools print every time in UTC, which parses the same anywhere.
const ENV = "SYSTEMD_COLORS=0 SYSTEMD_PAGER=cat LC_ALL=C TZ=UTC";

/** Puts sbin on PATH and sets a plain, UTC environment. */
const SCRIPT_PRELUDE = `export PATH="$PATH:/usr/sbin:/sbin:/usr/local/sbin"; export ${ENV}; `;
const SUDO = `sudo -n env PATH="$PATH" ${ENV}`;

/**
 * - `plain`: the login user.
 * - `auto`: root when it can be had without a password, else the login user.
 * - `root`: root or passwordless sudo, fails on anything else.
 * - `root-only`: root logins only, for hosts where sudo is turned off.
 */
type ScriptShellMode = "plain" | "auto" | "root" | "root-only";

const ERR = "SCRIPT_ERR:";

/**
 * The command line that runs a script sent on stdin. SSH hands it to the
 * login shell, which may be fish or csh, so the POSIX part runs under sh.
 */
export function scriptShell(mode: ScriptShellMode): string {
  return `sh -c ${shellQuote(posixShell(mode))}`;
}

function posixShell(mode: ScriptShellMode): string {
  switch (mode) {
    case "plain":
      return `${SCRIPT_PRELUDE}exec bash -s`;
    case "auto":
      return `${SCRIPT_PRELUDE}if [ "$(id -u)" = "0" ]; then exec bash -s; elif sudo -n true 2>/dev/null; then exec ${SUDO} bash -s; else exec bash -s; fi`;
    case "root":
      return `${SCRIPT_PRELUDE}if [ "$(id -u)" = "0" ]; then exec bash -s; else exec ${SUDO} bash -s; fi`;
    case "root-only":
      return `${SCRIPT_PRELUDE}if [ "$(id -u)" = "0" ]; then exec bash -s; else echo "${ERR}This needs root, or turn on Use sudo for this host"; exit 1; fi`;
  }
}

/**
 * Runs a script as root with a sudo password. The command is `plain`; all of
 * the returned stdin goes to the host. The password is read by the first
 * line into a shell variable and piped to `sudo -S`, so it is never in argv,
 * never in the environment and never run as a command. Root logins and
 * passwordless sudo skip the password. The script itself travels as base64.
 */
export function passwordSudoScript(
  script: string,
  password: string,
): { command: string; stdin: string } {
  if (/[\r\n\0]/.test(password)) {
    throw new Error("A sudo password can't contain a line break");
  }
  const run = `bash -c "$TERMIX_S"`;
  const stdin = `IFS= read -r TERMIX_PW
${password}
TERMIX_S=$(printf '%s' ${shellQuote(toBase64(script))} | base64 -d)
if [ "$(id -u)" = "0" ]; then unset TERMIX_PW; exec ${run}
elif sudo -n true 2>/dev/null; then unset TERMIX_PW; exec ${SUDO} ${run}
else P=$TERMIX_PW; unset TERMIX_PW; printf '%s\\n' "$P" | sudo -k -S -p '' env PATH="$PATH" ${ENV} ${run}; exit $?
fi
`;
  return { command: scriptShell("plain"), stdin };
}

/**
 * Runs a script in plain `sh`, for hosts with no bash. The first stdin line
 * is the sudo password or empty, and the script finds it in `$TERMIX_PW`. It
 * is never exported and never in argv. The rest of stdin is the script.
 */
export function posixScript(
  script: string,
  password = "",
): { command: string; stdin: string } {
  if (/[\r\n\0]/.test(password)) {
    throw new Error("A sudo password can't contain a line break");
  }
  const run = `${SCRIPT_PRELUDE}IFS= read -r TERMIX_PW; TERMIX_S=$(cat); eval "$TERMIX_S"`;
  return {
    command: `sh -c ${shellQuote(run)}`,
    stdin: `${password}\n${script}\n`,
  };
}

/**
 * Runs a script as root in plain `sh`, for hosts with no bash. Root logins
 * and passwordless sudo skip the password. It goes the same way as in
 * `posixScript`, and is never in argv. With none, sudo says why it refuses,
 * which `SUDO_REFUSED_RE` finds in stderr.
 */
export function posixRootScript(
  script: string,
  password = "",
): { command: string; stdin: string } {
  const run = `sh -c "$TERMIX_R"`;
  return posixScript(
    `TERMIX_R=${shellQuote(script)}
if [ "$(id -u)" = 0 ]; then unset TERMIX_PW; exec ${run}
elif [ -z "$TERMIX_PW" ] || sudo -n true 2>/dev/null; then unset TERMIX_PW; exec ${SUDO} ${run}
else printf '%s\\n' "$TERMIX_PW" | sudo -k -S -p '' env PATH="$PATH" ${ENV} ${run}; exit $?
fi`,
    password,
  );
}

const SCRIPT_END = "__TERMIX_END_OF_SCRIPT__";

/**
 * Like `posixScript`, but stdin stays open once the script has arrived, so a
 * long running script can watch it and stop when it closes. The script ends
 * at a marker line that is made new for every call.
 */
export function posixStreamScript(
  script: string,
  password = "",
): { command: string; stdin: string } {
  if (/[\r\n\0]/.test(password)) {
    throw new Error("A sudo password can't contain a line break");
  }
  const end = `${SCRIPT_END}${randomBytes(12).toString("hex")}`;
  const run = `${SCRIPT_PRELUDE}IFS= read -r TERMIX_PW; TERMIX_S=; while IFS= read -r L; do [ "$L" = ${end} ] && break; TERMIX_S="$TERMIX_S$L
"; done; eval "$TERMIX_S"`;
  return {
    command: `sh -c ${shellQuote(run)}`,
    stdin: `${password}\n${script}\n${end}\n`,
  };
}

/** sudo asked for a password or a terminal it did not get. */
export const SUDO_REFUSED_RE =
  /password is required|a terminal is required|no tty present/i;
/** sudo got a password and it was wrong. */
export const SUDO_WRONG_RE =
  /incorrect password|sorry, try again|no password was provided/i;

/**
 * Scripts print `SCRIPT_ERR:` lines (or the older `SERVICES_ERR:`) before a
 * non zero exit to explain a failure.
 */
export function scriptError(stdout: string): string {
  return stdout
    .split("\n")
    .map((line) => {
      if (line.startsWith(ERR)) return line.slice(ERR.length);
      if (line.startsWith("SERVICES_ERR:")) return line.slice(13);
      return null;
    })
    .filter((line): line is string => line !== null)
    .join("\n")
    .trim();
}

/** A line a script prints to explain why it stops. */
export function errLine(message: string): string {
  return `echo ${shellQuote(ERR + message)}`;
}

/**
 * Runs a long command in the background and stops it once stdin closes,
 * which happens when the SSH channel ends. A pty can't be trusted for this:
 * sudo keeps its own and the command would outlive the viewer.
 */
export function watchdog(command: string): string {
  return `${command} &
P=$!
trap 'kill $P 2>/dev/null' EXIT
cat >/dev/null
`;
}
