/**
 * Moves what the Login Security plugin and the 27.1 betas saved into the one
 * setting each rule has now. When both sides have a value the stricter one
 * wins. The new value is written before the old row goes, so a run that stops
 * half way is finished by the next one.
 */

import {
  createCurrentPluginSettingsRepository,
  createCurrentPluginStorageRepository,
  createCurrentSettingsRepository,
} from "../../database/repositories/factory.js";
import { DEVICES_PREFIX } from "./new-device.js";
import { readSecondFactorRule, stricterRule } from "./policy.js";

const ID = "login-security";
const SESSION_HOURS = "session_timeout_hours";
const DEFAULT_SESSION_HOURS = 24;
const AFTER_EXTERNAL = "second_factor_after_external_login";

/** Everything that changes how people sign in or connect. */
const RULE_KEYS = [
  "idleTimeoutMinutes",
  "maxSessionHours",
  "rememberDevice",
  "secondFactor",
  "applyToExternal",
  "connectFactor",
];

export async function mergeSavedRules(options: {
  pluginWasOff: boolean;
}): Promise<void> {
  const settings = createCurrentPluginSettingsRepository();
  const core = createCurrentSettingsRepository();

  const read = async (pluginId: string, key: string): Promise<unknown> => {
    const row = await settings.get(pluginId, "admin", null, key);
    if (!row || row.value === null) return undefined;
    try {
      return JSON.parse(row.value);
    } catch {
      return undefined;
    }
  };
  const write = (key: string, value: unknown) =>
    settings.set(ID, "admin", null, key, JSON.stringify(value));
  const drop = (pluginId: string, key: string) =>
    settings.delete(pluginId, "admin", null, key);

  if (options.pluginWasOff) {
    // These did nothing while the plugin was off, so they don't start now.
    await write("newDeviceNotice", false);
    for (const key of RULE_KEYS) await drop(ID, key);
  }

  const maxHours = Math.floor(Number(await read(ID, "maxSessionHours")));
  if (maxHours > 0) {
    const current =
      Number(await core.get(SESSION_HOURS)) || DEFAULT_SESSION_HOURS;
    await core.set(SESSION_HOURS, String(Math.min(current, maxHours)));
    await write("limitRemembered", true);
  }
  await drop(ID, "maxSessionHours");

  const rule = readSecondFactorRule(await read(ID, "secondFactor"));
  if (rule !== "off" && (await read(ID, "applyToExternal")) === true) {
    await core.set(AFTER_EXTERNAL, "true");
  }
  await drop(ID, "applyToExternal");

  const betaRule = readSecondFactorRule(
    await read("totp", "requireSecondFactor"),
  );
  if (betaRule !== "off") {
    await write("secondFactor", stricterRule(rule, betaRule));
  }
  await drop("totp", "requireSecondFactor");

  // The notice was on unless an admin turned it off. Known devices mean the
  // plugin was running.
  if ((await read(ID, "newDeviceNotice")) === undefined) {
    const keys = await createCurrentPluginStorageRepository().listKeys(ID);
    if (keys.some((key) => key.startsWith(DEVICES_PREFIX))) {
      await write("newDeviceNotice", true);
    }
  }
}
