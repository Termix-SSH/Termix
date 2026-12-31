import type { SourceField } from "../../../../types/host-sources.js";

const PREFIX = "features.cloud-providers.fields";

/** One form field, with its label and hint found by name. */
export function field(
  key: string,
  options: Omit<Partial<SourceField>, "key" | "labelKey" | "hintKey"> & {
    label?: string;
    hint?: string;
  } = {},
): SourceField {
  const { label, hint, ...rest } = options;
  return {
    key,
    kind: "text",
    labelKey: `${PREFIX}.${label ?? key}`,
    ...(hint ? { hintKey: `features.cloud-providers.hints.${hint}` } : {}),
    ...rest,
  };
}

export const apiToken = (hint: string) =>
  field("token", { kind: "secret", required: true, hint });
