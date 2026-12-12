import type { ComponentType } from "react";

/** The shape plugins passed when layouts could be swapped. Kept for them. */
export interface RegisteredLayout {
  id: string;
  pluginId?: string;
  component: ComponentType;
  mobileComponent?: ComponentType;
  defaultTheme?: string;
}

/** Termix has one shell now, so a layout is accepted and never drawn. */
export function registerLayout(item: RegisteredLayout): () => void {
  void item;
  return () => undefined;
}
