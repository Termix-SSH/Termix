/**
 * Host templates over sync. Links in a setup travel as sync ids. One with no
 * row here is kept as the sync id, so sending the template back loses nothing.
 */

import { templateName } from "../../types/host-templates.js";
import {
  cleanSetup,
  decodeSetup,
  encodeSetup,
  mapSetupLinks,
  type TemplateSetup,
} from "../hosts/templates/setup.js";
import { consume } from "../plugins/registry.js";
import type { SyncRow } from "../plugins/sdk/backend.js";
import { isRecord } from "../utils/values.js";
import type { PluginHostSettingsSync } from "./host-plugin-settings.js";
import type { ResolveId, ResolveSyncId } from "./wire.js";

/** Feature settings that name a feature's own rows, translated by it. */
async function mapPluginSettings(
  setup: TemplateSetup,
  direction: keyof PluginHostSettingsSync,
  userId: string,
): Promise<TemplateSetup> {
  if (!isRecord(setup.pluginSettings)) return setup;
  const pluginSettings: Record<string, unknown> = {};
  for (const [pluginId, values] of Object.entries(setup.pluginSettings)) {
    const hook = consume<PluginHostSettingsSync>(
      `${pluginId}.hostSettingsSync`,
    )?.[direction];
    if (!hook || !isRecord(values)) {
      pluginSettings[pluginId] = values;
      continue;
    }
    const mapped: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      mapped[key] = await hook(key, value, userId);
    }
    pluginSettings[pluginId] = mapped;
  }
  return { ...setup, pluginSettings };
}

export async function templateToWire(
  row: SyncRow,
  resolveSyncId: ResolveSyncId,
): Promise<SyncRow> {
  const setup = await mapSetupLinks(
    decodeSetup(row.setup),
    async (target, link) =>
      typeof link === "number" ? resolveSyncId(target, link) : link,
  );
  return {
    ...row,
    setup: JSON.stringify(
      await mapPluginSettings(setup, "exportValue", String(row.userId)),
    ),
  };
}

export async function templateFromWire(
  row: SyncRow,
  resolveId: ResolveId,
  userId: string,
): Promise<SyncRow> {
  const name = templateName(row.name);
  const clean = cleanSetup(decodeSetup(row.setup));
  if (!name || !clean) throw new Error("Not a host template");
  const setup = await mapSetupLinks(clean, async (target, link) =>
    // Only sync ids travel. A number would be some other row here.
    typeof link === "string" ? ((await resolveId(target, link)) ?? link) : null,
  );
  const stored = encodeSetup(
    await mapPluginSettings(setup, "importValue", userId),
  );
  if (!stored) throw new Error("The host template is too large");
  return { ...row, name, setup: stored };
}
