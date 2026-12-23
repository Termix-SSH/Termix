/** Lowercase, without IPv6 brackets or a dot at the end. */
function plainHost(host: string): string {
  const name = host.trim().toLowerCase().replace(/\.$/, "");
  return name.startsWith("[") && name.endsWith("]") ? name.slice(1, -1) : name;
}

/**
 * Whether the browser would send Termix's login cookie to this address, or
 * take one from it that Termix reads. Cookies ignore the port, so the same
 * name is enough, and so is a parent or sub domain.
 */
export function sharesCookieSiteWithPage(
  targetHost: string,
  pageHost: string,
): boolean {
  const target = plainHost(targetHost);
  const page = plainHost(pageHost);
  if (!target || !page) return false;
  return (
    target === page ||
    target.endsWith(`.${page}`) ||
    page.endsWith(`.${target}`)
  );
}

/** Whether a page the browser opens itself is safe to open from here. */
export function mayOpenDirectly(url: string): boolean {
  return !sharesCookieSiteWithPage(
    new URL(url).hostname,
    window.location.hostname,
  );
}
