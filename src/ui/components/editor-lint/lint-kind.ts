export type LintKind = "json" | "jsonc" | "yaml";

/** Files whose JSON may hold comments and trailing commas. */
const JSONC_NAMES =
  /^((ts|js)config(\..+)?\.json|\.?devcontainer\.json|\.eslintrc\.json|deno\.json|.+\.code-workspace)$/;

/** Which checker a file gets, or null for none. */
export function lintKind(path: string): LintKind | null {
  const lower = path.toLowerCase().replace(/\\/g, "/");
  const name = lower.split("/").pop() ?? "";
  if (/\.ya?ml$/.test(name)) return "yaml";
  if (name.endsWith(".jsonc") || JSONC_NAMES.test(name)) return "jsonc";
  if (!name.endsWith(".json")) return null;
  return lower.includes("/.vscode/") ? "jsonc" : "json";
}
