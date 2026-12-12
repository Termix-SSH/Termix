const DOCS = "https://docs.termix.site/plugins/totp";

/** A page of the two-step login docs. */
export function docsUrl(page?: string, anchor?: string): string {
  const clean = (page ?? "").replace(/^\/+|\/+$/g, "");
  const url = clean ? `${DOCS}/${clean}` : DOCS;
  return anchor ? `${url}#${anchor.replace(/^#/, "")}` : url;
}
