export function remToPx(
  element: Element | null,
  name: string,
  fallback: number,
) {
  if (!element) return fallback;
  const raw = getComputedStyle(element).getPropertyValue(name).trim();
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const value = parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;
  return raw.endsWith("rem") ? value * (root || 14) : value;
}
