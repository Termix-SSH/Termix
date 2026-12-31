/** A KDC as host, host:port or a full URL, to a URL with a scheme and port. */
export function normalizeKdcUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  const withScheme = /^[a-z]+:\/\//i.test(value) ? value : `tcp://${value}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) return "";
    const port = url.port || (url.protocol === "https:" ? "" : "88");
    return `${url.protocol}//${url.hostname.includes(":") ? `[${url.hostname}]` : url.hostname}${port ? `:${port}` : ""}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return "";
  }
}
