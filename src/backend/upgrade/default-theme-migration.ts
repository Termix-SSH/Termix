/**
 * Before 27.1 Termix was dark for anyone who had not picked a theme. A fresh
 * install now follows the system, so a server coming from an older release
 * gets Dark as its default. An admin can change it in Look.
 */
import { createCurrentSettingsRepository } from "../database/repositories/factory.js";
import { isOlderVersion, upgradedFrom } from "./before-upgrade.js";

const THEME_SETTING = "ui.theme";

export async function runDefaultThemeMigration(
  from: string | null = upgradedFrom(),
): Promise<boolean> {
  if (!from || !isOlderVersion(from, "27.1.0")) return false;
  const settings = createCurrentSettingsRepository();
  if (await settings.get(THEME_SETTING)) return false;
  await settings.set(THEME_SETTING, "dark");
  return true;
}
