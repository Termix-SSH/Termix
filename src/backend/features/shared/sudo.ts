import type { SshConnectHost } from "../../hosts/connect/types.js";

// Running a command with sudo when the password goes in on stdin, so it never
// shows up in the remote process list.

/**
 * The password to answer a prompt inside a shell with. A program in the shell
 * can print any prompt and read the answer, so a login the owner only lent is
 * never given.
 */
export function promptPassword(
  host: SshConnectHost | null,
  kind: "sudo" | "login" = "sudo",
): string | undefined {
  const login = host?.loginLent ? undefined : host?.password;
  const sudo = host?.sudoPassword;
  const value = kind === "sudo" ? sudo || login : login || sudo;
  return typeof value === "string" && value ? value : undefined;
}

/** `command` under sudo reading the password from stdin, stderr merged in. */
export function sudoStdinCommand(command: string): string {
  return `sudo -S -p '' ${command} 2>&1`;
}

/** The password line to write to stdin for sudoStdinCommand. */
export function sudoStdin(password: string): string {
  return `${password}\n`;
}

const PROMPT_AT_START = /^\[sudo\] password for [^\n:]{1,200}:\s*/;
const PROMPT_ANYWHERE = /\[sudo\] password for [^\n:]{1,200}:\s*/g;

/**
 * Drops the "[sudo] password for user:" line some sudo builds print even
 * with -p ''. Only the start of the output is checked, so a file that
 * contains that text keeps it.
 */
export function stripSudoPromptPrefix(stdout: Buffer): Buffer {
  const match = stdout
    .toString("utf8", 0, Math.min(stdout.length, 256))
    .match(PROMPT_AT_START);
  return match ? stdout.subarray(Buffer.byteLength(match[0])) : stdout;
}

/** Drops every sudo prompt line from text output, like a directory listing. */
export function stripSudoPrompts(text: string): string {
  return text.replace(PROMPT_ANYWHERE, "");
}

/** sudo's own words for a wrong password. */
export function isSudoPasswordRejected(...outputs: string[]): boolean {
  return outputs.some((output) => {
    const lower = output.toLowerCase();
    return (
      lower.includes("sorry, try again") || lower.includes("incorrect password")
    );
  });
}
