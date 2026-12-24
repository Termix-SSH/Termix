export function splitPath(path: string): string[] {
  return path
    .split(/\s*\/\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function normalizePath(path: string): string {
  return splitPath(path).join(SEP);
}

export const SEP = " / ";
