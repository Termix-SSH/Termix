import DOCS_PAGES from "./docs-pages.json";

export const DOCS_URL = "https://docs.termix.site";

/**
 * Published paths also work during betas, before the new guides go live.
 * The docs build checks each path and heading.
 */
export type DocsPage = keyof typeof DOCS_PAGES;

/** Full URL of a core docs page. */
export function docsUrl(page: DocsPage = "home"): string {
  const path = DOCS_PAGES[page] ?? "";
  return path ? `${DOCS_URL}/${path}` : `${DOCS_URL}/`;
}

export { DOCS_PAGES };
