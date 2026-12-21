// Running a command with sudo when the password goes in on stdin, so it never
// shows up in the remote process list.

/** `command` under sudo reading the password from stdin, stderr merged in. */
export function sudoStdinCommand(command: string): string {
  return `sudo -S -p '' ${command} 2>&1`;
}

/** The password line to write to stdin for sudoStdinCommand. */
export function sudoStdin(password: string): string {
  return `${password}\n`;
}

const PROMPT_AT_START = /^\[sudo\] password for .+?:\s*/;
const PROMPT_ANYWHERE = /\[sudo\] password for .+?:\s*/g;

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
