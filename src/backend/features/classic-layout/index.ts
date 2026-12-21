import {
  createCurrentPluginSettingsRepository,
  createCurrentSettingsRepository,
  createCurrentUiPreferenceRepository,
  createCurrentUserPreferenceRepository,
} from "../../database/repositories/factory.js";
import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { activate } from "./activate.js";
import { moveRetiredLayoutPrefs } from "./retired-layouts.js";

export async function start(ctx: FeatureContext): Promise<void> {
  try {
    const moved = await moveRetiredLayoutPrefs({
      settings: createCurrentSettingsRepository(),
      userPreferences: createCurrentUserPreferenceRepository(),
      uiPreferences: createCurrentUiPreferenceRepository(),
      pluginSettings: createCurrentPluginSettingsRepository(),
    });
    if (moved > 0) ctx.log.info(`Moved ${moved} old layout preferences`);
  } catch (error) {
    ctx.log.error("Could not move old layout preferences", error);
  }
  await activate(pluginContextFor(ctx));
}
