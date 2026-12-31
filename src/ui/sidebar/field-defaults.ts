import type { QuickConnectField } from "@/app-api";

/** The values a protocol's fields start with. */
export function fieldDefaults(
  fields: QuickConnectField[] | undefined,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields ?? []) {
    if (field.defaultValue !== undefined)
      values[field.key] = field.defaultValue;
  }
  return values;
}
