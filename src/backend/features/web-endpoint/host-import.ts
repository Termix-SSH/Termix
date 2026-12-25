import { serializeWebUiConfig } from "./config.js";

/** Reads a host's web pages from an import file. Null when it has none. */
export function hostImportNormalizer(
  raw: Record<string, unknown>,
): Record<string, unknown> | null {
  if (raw.enableWebUi === undefined && raw.webUiConfig === undefined) {
    return null;
  }
  return {
    enableWebUi: !!raw.enableWebUi,
    webUiConfig: raw.webUiConfig ? serializeWebUiConfig(raw.webUiConfig) : null,
  };
}
