/** The choices for "about": everything, each source, each kind seen. */

export function matchOptions(categories: string[]): string[] {
  const sources = new Set<string>();
  for (const category of categories) {
    const dot = category.indexOf(".");
    if (dot > 0) sources.add(`${category.slice(0, dot)}.*`);
  }
  return [...new Set(["*", ...[...sources].sort(), ...[...categories].sort()])];
}
