import { load as loadYaml } from "js-yaml";
import { ImportFormatError } from "./types.js";

export function parseYaml(text: string): unknown {
  try {
    return loadYaml(text, { maxAliases: 1000 });
  } catch (error) {
    throw new ImportFormatError(
      "unreadable",
      `The file is not valid YAML: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`,
    );
  }
}

/** The top level map of a YAML file. */
export function readYaml(text: string): Record<string, unknown> {
  const value = parseYaml(text);
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
