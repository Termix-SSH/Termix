/**
 * A request path the way Express matches it to a route: no query, and case
 * and one slash at the end do not matter. Path based checks (rate limits,
 * session rules) compare against this.
 */
export function routingPath(raw: string): string {
  const path = raw.split("?")[0].toLowerCase();
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}
