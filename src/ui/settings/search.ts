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
function fieldEntry(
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

/** Lower case, with "two-step" and "two step" the same. */
const plain = (text: string) => text.toLowerCase().replace(/-/g, " ");

function words(entry: SettingEntry, translate: Translate): string {
  const label = translate(labelKeyOf(entry));
  const optional = (key: string) => {
    const text = translate(key);
    return text === key ? "" : text;
  };
  const hint = optional(entry.hintKey ?? `settings.${entry.id}Hint`);
  // Words people type that the label and hint don't have.
  const more = optional(`settings.keywords.${entry.id.replaceAll(":", ".")}`);
  // A feature's name finds its settings, like "docker".
  const [feature, key] = entry.id.split(":");
  const name = key ? optional(pluginKey(feature, "plugin.name")) : "";
  return `${label} ${hint} ${more} ${name}`;
}

/** Whether a word of the text starts with this. */
const startsWord = (text: string, part: string) =>
  ` ${text}`.includes(` ${part}`);

/**
 * Items whose label, hint or keywords hold every word of the query. Labels
 * that match come first, then words that match from their start.
 */
export function searchSettings(
  items: SearchItem[],
  query: string,
  translate: Translate,
): SearchItem[] {
  const parts = plain(query).split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const scored: { item: SearchItem; score: number }[] = [];
  for (const item of items) {
    const placeKey = item.place.startsWith("plugin:")
      ? pluginKey(item.place.slice(7), "plugin.name")
      : `settings.place.${item.place}`;
    const text = plain(
      `${words(item.entry, translate)} ${translate(placeKey)} ${item.pageName ?? ""}`,
    );
    if (!parts.every((part) => text.includes(part))) continue;
    const label = plain(translate(labelKeyOf(item.entry)));
    const score = label.startsWith(parts[0])
      ? 0
      : startsWord(label, parts[0])
        ? 1
        : parts.every((part) => startsWord(text, part))
          ? 2
          : 3;
    scored.push({ item, score });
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
