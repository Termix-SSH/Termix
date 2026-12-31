interface SnippetExecutionResult {
  success: boolean;
  /** The command's exit code, or null when the host sent none. */
  exitCode: number | null;
  output: string;
  error?: string;
}

export { resolveSnippetContent as resolveSnippetCommand } from "../../../types/snippets/variables.js";
export function getSnippetExecutionTimeoutMs(
  value = process.env.SNIPPET_EXECUTION_TIMEOUT_SECONDS,
): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;

  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;

  return seconds * 1000;
}

export function createSnippetExecutionResult(
  exitCode: number | null,
  output: string,
  errorOutput: string,
  signal?: string,
): SnippetExecutionResult {
  const success =
    exitCode === 0 || (exitCode === null && !signal && !errorOutput);
  const error = [errorOutput, signal ? `Killed by signal ${signal}` : ""]
    .filter(Boolean)
    .join("\n");
  return {
    success,
    exitCode,
    output,
    ...(error ? { error } : {}),
  };
}

/** Tries before giving up on a password sudo keeps refusing. */
export const MAX_SUDO_ANSWERS = 3;

/** True for a command that calls sudo, so only those get a pty. */
export function usesSudo(command: string): boolean {
  return /(^|[\s;&|(`])sudo(\s|$)/.test(command);
}

/** Whether output ends at sudo's password prompt ("Password:" on macOS). */
export function endsWithSudoPrompt(output: string): boolean {
  return /(?:\[sudo\] (?:password for|Passwort für|Mot de passe de) [^\r\n]*|\[sudo: authenticate\] Password|(?:^|\n)Password):[^\S\r\n]*$/.test(
    output.slice(-200),
  );
}

/** Output with every saved secret value it echoes replaced by dots. */
export function maskSecrets(
  text: string,
  secrets: Record<string, string>,
): string {
  let masked = text;
  const values = Object.values(secrets)
    .filter((value) => value.length >= 3)
    // A terminal shows the line breaks of a value as CR LF.
    .flatMap((value) => {
      const unix = value.replace(/\r\n/g, "\n");
      return [...new Set([value, unix, unix.replace(/\n/g, "\r\n")])];
    })
    .sort((a, b) => b.length - a.length);
  for (const value of values) masked = masked.split(value).join("••••");
  return masked;
}
