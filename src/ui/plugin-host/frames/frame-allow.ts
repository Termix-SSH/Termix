/**
 * Permissions Policy features delegated to sandboxed plugin iframes:
 *
 * - `clipboard-write`: lets a frame copy to the clipboard after a user click.
 * - `focus-without-user-activation *`: lets a sandboxed (`allow-scripts`,
 *   opaque origin) plugin frame programmatically refocus its controls (such as
 *   xterm.js' hidden textarea after async Tab completion or tab switches)
 *   without Chromium blocking `focus()` due to missing user activation.
 *
 * Firefox does not recognize these Permissions Policy tokens and logs a
 * console warning per frame when they are present.
 */
const CHROMIUM_FRAME_ALLOW =
  "clipboard-write; focus-without-user-activation *";

export function frameAllowFor(userAgent: string): string | undefined {
  return /firefox/i.test(userAgent) ? undefined : CHROMIUM_FRAME_ALLOW;
}

export const FRAME_ALLOW = frameAllowFor(
  typeof navigator !== "undefined" ? navigator.userAgent : "",
);
