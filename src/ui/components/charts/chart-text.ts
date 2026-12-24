type Translate = (key: string, values?: Record<string, string>) => string;

/** What a line shows in words: its newest, lowest and highest value. */
export function trendText(
  t: Translate,
  data: Array<number | null | undefined>,
  format: (value: number) => string,
): string {
  const values = data.filter((v): v is number => Number.isFinite(v));
  if (!values.length) return t("common.noData");
  return t("common.chartTrend", {
    now: format(values[values.length - 1]),
    low: format(Math.min(...values)),
    high: format(Math.max(...values)),
  });
}
