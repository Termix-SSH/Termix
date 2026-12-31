/**
 * Keeps saved secrets out of places that record what was typed, like command
 * history. The snippets feature sets the check while it runs.
 */

type Check = (userId: string, text: string) => Promise<boolean>;

let running: Check | null = null;

export function setSecretGuard(check: Check | null): void {
  running = check;
}

/** True when the text holds one of the user's saved secret values. */
export async function holdsSecret(
  userId: string,
  text: string,
): Promise<boolean> {
  return running ? running(userId, text) : false;
}

/** Command history only keeps plain ASCII, so values are compared both ways. */
export function containsValue(text: string, values: string[]): boolean {
  return values.some((value) => {
    const lines = value.trim().split(/\r?\n/);
    // A key pasted over several lines is saved one line at a time.
    const parts =
      lines.length > 1 ? lines.filter((line) => line.length >= 8) : lines;
    return parts
      .flatMap((part) => [part, part.replace(/[^\x20-\x7e]/g, "")])
      .some((part) => part.length >= 3 && text.includes(part));
  });
}
