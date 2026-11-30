/**
 * Permissions Policy features delegated to plugin iframes.
 *
 * - `clipboard-write`: lets a frame copy to the clipboard after a user click.
 * - `local-network-access *`, `local-network *`, `loopback-network *`: plugin
 *   frames run with `sandbox="allow-scripts"` (opaque `null` origin), which
 *   never matches `'self'` or `'src'`. Without explicit wildcard delegation,
 *   Chrome 142+ Local Network Access blocks sandboxed frames from loading
 *   their own `/plugin-assets/` scripts when Termix is served on a LAN or
 *   loopback address. Network destinations remain restricted to the plugin's
 *   own routes by `pluginFrameCsp`.
 * - `focus-without-user-activation *`: only for a full pane view, the one the
 *   user works in, so it can put focus back (like a terminal after a tab
 *   switch). Background, inline, bar and overlay frames never get it, so they
 *   can't pull focus away.
 *
 * Firefox does not recognize these Permissions Policy tokens and logs a
 * console warning per frame when they are present.
 */
const CHROMIUM_FRAME_ALLOW =
  "clipboard-write; local-network-access *; local-network *; loopback-network *";
const FOCUS = "focus-without-user-activation *";

export function frameAllowFor(
  userAgent: string,
  options: { focus?: boolean } = {},
): string | undefined {
  if (/firefox/i.test(userAgent)) return undefined;
  return options.focus
    ? `${CHROMIUM_FRAME_ALLOW}; ${FOCUS}`
    : CHROMIUM_FRAME_ALLOW;
}

const userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "";

export const FRAME_ALLOW = frameAllowFor(userAgent);

/** For a full pane view the user works in. */
export const FRAME_ALLOW_FOCUS = frameAllowFor(userAgent, { focus: true });
