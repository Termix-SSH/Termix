import { getBackendUrl } from "@/api/client";

/** The server root as a frame reaches it, like https://host/base. */
export function frameBaseUrl(): string {
  // Resolve against the origin, never the page URL. A page can carry a route, a
  // query like ?success=true after a login redirect, or a hash, and none of
  // those belong in a frame URL: the frame would request the app shell instead
  // of /plugin-assets/... and never start.
  const { origin, href } = window.location;
  const url = new URL(
    getBackendUrl("") || "/",
    origin === "null" ? href : origin,
  );
  url.search = "";
  url.hash = "";
  return url.href.replace(/\/+$/, "");
}

/** Where a frame page loads from. */
export function frameUrl(
  pluginId: string,
  hash: Record<string, string | undefined>,
): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(hash)) {
    if (value !== undefined) params.set(name, value);
  }
  return `${frameBaseUrl()}/plugin-assets/${encodeURIComponent(pluginId)}/_frame/frame.html#${params.toString()}`;
}
