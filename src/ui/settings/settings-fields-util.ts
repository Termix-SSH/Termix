import { isFieldActive } from "../../backend/plugins/sdk/settings";
import type { PluginSettingsField } from "@/api/plugins-api";

/**
 * Whether the generic form draws a field: not hidden (the plugin edits it in
 * its own UI) and its `requires` gate satisfied.
 *
 * Kept out of the component file so both the settings page and the host editor
 * section can import it without dragging a component along.
 */
export function isFieldShown(
  field: PluginSettingsField,
  values: Record<string, unknown>,
): boolean {
  return !field.hidden && isFieldActive(field, values);
}

/** Whether a plugin has any field the generic form would ever draw. */
export function hasVisibleFields(fields: PluginSettingsField[]): boolean {
  return fields.some((field) => !field.hidden);
}

/** Whether Settings lists a page for this plugin, by the same rule it uses. */
export function hasSettingsPage(
  plugin: {
    enabled: boolean;
    state: string;
    contributes?: {
      settings?: {
        user?: PluginSettingsField[];
        admin?: PluginSettingsField[];
      };
    } | null;
  },
  isAdmin: boolean,
): boolean {
  const settings = plugin.contributes?.settings;
  return (
    plugin.enabled &&
    plugin.state === "active" &&
    (hasVisibleFields(settings?.user ?? []) ||
      (isAdmin && hasVisibleFields(settings?.admin ?? [])))
  );
}

/**
 * The entries a list field shows. A string is a value saved while the field
 * was a textarea: one entry per non-blank line, as the server converts it on
 * the next save.
 */
export function listEntries(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string");
  }
  if (typeof value === "string") {
    return value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "");
  }
  return [];
}
