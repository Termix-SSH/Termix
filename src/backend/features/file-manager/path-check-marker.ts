/** The short lived file the shell path check makes in the home folder. */
export const PATH_CHECK_PREFIX = ".termix-path-check-";

const MARKER = /^\.termix-path-check-[0-9a-f-]{36}$/;

/** Listings leave the marker out, and old ones may be cleared. */
export function isPathCheckMarker(name: string): boolean {
  return MARKER.test(name);
}
