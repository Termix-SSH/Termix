export function isTabKeyEvent(event: KeyboardEvent): boolean {
  return event.key === "Tab" || event.code === "Tab" || event.keyCode === 9;
}

export function isPhysicalShortcutKey(
  event: Pick<KeyboardEvent, "code" | "key">,
  code: string,
  fallbackKey: string,
): boolean {
  return event.code
    ? event.code === code
    : event.key.toLowerCase() === fallbackKey;
}

/**
 * Tab opens history suggestions only while the command word itself is
 * typed. Past it (file names, arguments) Tab goes to the shell, which knows
 * what is on disk.
 */
export function historyCompletesTab(currentLine: string): boolean {
  const line = currentLine.trimStart();
  return line.length > 0 && !/\s/.test(line);
}
