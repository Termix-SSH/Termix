const sheets = import.meta.glob<string>("./themes/*.css", {
  query: "?raw",
  import: "default",
});

/** A theme's own sheet as text, for frames that draw outside this page. */
export async function themeCssText(id: string): Promise<string[]> {
  const load = sheets[`./themes/${id}.css`];
  if (!load) return [];
  try {
    return [await load()];
  } catch {
    return [];
  }
}
