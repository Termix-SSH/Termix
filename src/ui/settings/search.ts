import { pluginKey } from "@/lib/plugin-i18n";
import type { PluginSettingsField, PluginSummary } from "@/api/plugins-api";
import { hasSettingsPage } from "./settings-fields-util";
import {
  PLACES,
  canSeeEntry,
  canSeePlace,
  labelKeyOf,
  type PlaceDef,
  type SettingEntry,
  type Viewer,
} from "./places";

export interface SearchItem {
  /** The place, or `plugin:<id>`. */
  place: string;
  entry: SettingEntry;
  pageName?: string;
}

type Translate = (key: string) => string;

/** A manifest field as a searchable entry, anchored by feature and key. */
export function fieldEntry(
  feature: string,
  field: PluginSettingsField,
  advanced = false,
): SettingEntry {
  return {
    id: `${feature}:${field.key}`,
    labelKey: field.labelKey ? pluginKey(feature, field.labelKey) : undefined,
    hintKey: field.descriptionKey
      ? pluginKey(feature, field.descriptionKey)
      : undefined,
    ...(advanced ? { advanced: true } : {}),
  };
}

function fieldsOf(
  plugin: PluginSummary | undefined,
  scope: "user" | "admin",
): PluginSettingsField[] {
  return (plugin?.contributes?.settings?.[scope] ?? []).filter(
    (field) => !field.hidden,
  );
}

/** Every setting this person can reach, with the place it is on. */
export function searchItems(
  viewer: Viewer,
  plugins: PluginSummary[],
  pluginPages: string[],
  places: PlaceDef[] = PLACES,
): SearchItem[] {
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const items: SearchItem[] = [];
  for (const place of places) {
    if (!canSeePlace(place, viewer)) continue;
    for (const entry of place.entries)
      if (canSeeEntry(entry, viewer)) items.push({ place: place.id, entry });
    for (const placed of place.fields ?? []) {
      if (placed.scope === "admin" && !viewer.isAdmin) continue;
      for (const field of fieldsOf(byId.get(placed.feature), placed.scope)) {
        if (placed.only && !placed.only.includes(field.key)) continue;
        if (field.type === "custom" && !field.labelKey) continue;
        items.push({
          place: place.id,
          entry: fieldEntry(
            placed.feature,
            field,
            placed.advanced?.includes(field.key),
          ),
        });
      }
    }
  }
  for (const id of pluginPages) {
    const plugin = byId.get(id);
    for (const scope of ["user", "admin"] as const) {
      if (scope === "admin" && !viewer.isAdmin) continue;
      for (const field of fieldsOf(plugin, scope)) {
        if (!field.labelKey) continue;
        items.push({
          place: `plugin:${id}`,
          pageName: plugin?.name,
          entry: {
            ...fieldEntry(id, field),
            id: `${id}:${scope}:${field.key}`,
          },
        });
      }
    }
  }
  return items;
}

function words(entry: SettingEntry, translate: Translate): string {
  const label = translate(labelKeyOf(entry));
  const hintKey = entry.hintKey ?? `settings.${entry.id}Hint`;
  const hint = translate(hintKey);
  return `${label} ${hint === hintKey ? "" : hint}`.toLowerCase();
}

/**
 * Items whose label or hint holds every word of the query, labels that
 * start with the query first.
 */
export function searchSettings(
  items: SearchItem[],
  query: string,
  translate: Translate,
): SearchItem[] {
  const parts = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const scored: { item: SearchItem; score: number }[] = [];
  for (const item of items) {
    const placeKey = item.place.startsWith("plugin:")
      ? pluginKey(item.place.slice(7), "plugin.name")
      : `settings.place.${item.place}`;
    const text =
      `${words(item.entry, translate)} ${translate(placeKey)} ${item.pageName ?? ""}`.toLowerCase();
    if (!parts.every((part) => text.includes(part))) continue;
    const label = translate(labelKeyOf(item.entry)).toLowerCase();
    scored.push({
      item,
      score: label.startsWith(parts[0]) ? 0 : label.includes(parts[0]) ? 1 : 2,
    });
  }
  return scored.sort((a, b) => a.score - b.score).map((entry) => entry.item);
}

/** Plugins that get their own page in the Plugins group. */
export function pluginPageIds(
  plugins: PluginSummary[],
  isAdmin: boolean,
): string[] {
  return plugins
    .filter((plugin) => !plugin.builtIn && hasSettingsPage(plugin, isAdmin))
    .map((plugin) => plugin.id);
}
