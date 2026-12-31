/** Compares what two runs of the same upgrade left in a database. */

/** By table.column, or table.column[key] for the tables of settings. */
export type Content = Record<string, string[]>;
type Row = Record<string, unknown>;

const DATES =
  /20\d\d-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?Z?|\b1[78]\d{11}\b|\b1[78]\d{8}\b/g;

/** Takes out the times of the last day. */
function steady(text: string): string {
  const day = Date.now() - 86_400_000;
  return text.replace(DATES, (found) => {
    const number = Number(found);
    const at = Number.isNaN(number)
      ? Date.parse(/Z$/.test(found) ? found : `${found.replace(" ", "T")}Z`)
      : number < 1e11
        ? number * 1000
        : number;
    return at > day ? "<now>" : found;
  });
}

function shown(value: unknown): string {
  if (value === null) return "<null>";
  if (value instanceof Date) return steady(value.toISOString());
  return (
    steady(typeof value === "object" ? JSON.stringify(value) : String(value)) ||
    "<empty>"
  );
}

export function contentOf(tables: Record<string, Row[]>): Content {
  const content: Content = {};
  for (const [table, rows] of Object.entries(tables)) {
    const keyed = /^(settings|plugin_\w+)$/.test(table);
    for (const row of rows) {
      for (const [name, value] of Object.entries(row)) {
        const key = keyed ? `[${row.plugin_id ?? ""} ${row.key ?? ""}]` : "";
        (content[`${table}.${name}${key}`] ??= []).push(shown(value));
      }
    }
  }
  for (const values of Object.values(content)) values.sort();
  return content;
}

/** Where they differ. Of the random ones only set or not is compared. */
export function differences(
  good: Content,
  other: Content,
  random: Set<string> = new Set(),
): string[] {
  const plain = (key: string, values: string[] = []) =>
    random.has(key)
      ? values.map((v) => (/^<(null|empty)>$/.test(v) ? v : "<set>")).sort()
      : values;
  return [...new Set([...Object.keys(good), ...Object.keys(other)])].filter(
    (key) =>
      JSON.stringify(plain(key, good[key])) !==
      JSON.stringify(plain(key, other[key])),
  );
}
