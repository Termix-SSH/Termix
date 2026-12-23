/**
 * A request path the way Express matches it to a route: no query, and case
 * does not matter. Path based checks (rate limits, session rules) compare
 * against this so a differently cased URL cannot reach the same handler
 * without them.
 */
export function routingPath(raw: string): string {
  return raw.split("?")[0].toLowerCase();
}
