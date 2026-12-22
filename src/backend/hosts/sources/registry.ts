import type { SourceType } from "./types.js";

const types = new Map<string, SourceType>();

/** Called by a feature when it starts. Returns how to take it out again. */
export function registerSourceType(type: SourceType): () => void {
  types.set(type.id, type);
  return () => {
    if (types.get(type.id) === type) types.delete(type.id);
  };
}

export function sourceType(id: string): SourceType | null {
  return types.get(id) ?? null;
}

export function listSourceTypes(): SourceType[] {
  return [...types.values()].sort((a, b) => a.id.localeCompare(b.id));
}
