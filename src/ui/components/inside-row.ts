import * as React from "react";

/** Clicks in a row menu bubble through the portal; only count real row clicks. */
export function insideRow(event: React.MouseEvent<HTMLElement>): boolean {
  return event.currentTarget.contains(event.target as Node);
}
