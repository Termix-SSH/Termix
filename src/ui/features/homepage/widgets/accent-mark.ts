import type { CSSProperties } from "react";

/** A solid accent mark along the top of a tile, in the tile's own color. */
export function accentMark(color: string): CSSProperties {
  return { boxShadow: `inset 0 calc(2 * var(--tmx-line-width)) 0 ${color}` };
}
