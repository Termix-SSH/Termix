import { getErrorMessage } from "../../utils/error-message.js";
import * as pluginSettings from "../../plugins/settings.js";
import { parseDisplay, type X11Display } from "../shared/x11.js";
import { manifest as terminalManifest } from "../ssh-terminal/manifest.js";
import type { FeatureContext } from "../types.js";

const KEY = "x11Display";

/** The X server the admin named. Terminals and X11 apps use the same one. */
export async function readXServer(): Promise<X11Display | null> {
  return parseDisplay(
    await pluginSettings.getSetting(terminalManifest, "admin", null, KEY),
  );
}

/**
 * X11 apps had a setting of their own for the same X server. Its value moves
 * to the terminal's, which wins when both are set.
 */
export async function moveOwnXServer(ctx: FeatureContext): Promise<void> {
  try {
    const own = await ctx.settings.get(KEY);
    if (!own) return;
    const shared = await pluginSettings.getSetting(
      terminalManifest,
      "admin",
      null,
      KEY,
    );
    if (!shared) {
      const error = await pluginSettings.setSetting(
        terminalManifest,
        "admin",
        null,
        KEY,
        own,
      );
      if (error) throw new Error(error);
    }
    await ctx.settings.set(KEY, "");
  } catch (error) {
    ctx.log.warn(
      `The X server setting could not be moved: ${getErrorMessage(error)}`,
    );
  }
}
