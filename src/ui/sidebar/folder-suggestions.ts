import { normalizePath } from "@/hosts/folder-path";

/**
 * Folders to nest a new one under, from what is typed so far: paths that
 * start with it, then paths that contain it. A path typed out in full is
 * left out, since picking it again changes nothing.
 */
export function folderSuggestions(
  typed: string,
  existingPaths: string[],
): string[] {
  const query = normalizePath(typed).toLowerCase();
  if (!query) return [];
  const unique = [...new Set(existingPaths.map(normalizePath))].filter(
    (path) => path && path.toLowerCase() !== query,
  );
  const starts = unique.filter((p) => p.toLowerCase().startsWith(query));
  const contains = unique.filter(
    (p) => !starts.includes(p) && p.toLowerCase().includes(query),
  );
  return [...starts.sort(), ...contains.sort()].slice(0, MAX_SUGGESTIONS);
}

export const MAX_SUGGESTIONS = 6;
