/** The icon of a website, or nothing when the address is not one. */
export function getFaviconUrl(url: string, size = 64): string {
  try {
    const domain = new URL(url).hostname;
    return `https://www.google.com/s2/favicons?sz=${size}&domain_url=${encodeURIComponent(domain)}`;
  } catch {
    return "";
  }
}
