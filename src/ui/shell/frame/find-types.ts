import type { ComponentType } from "react";

export type IconComponent = ComponentType<{
  className?: string;
  size?: number;
}>;

export interface FindItem {
  id: string;
  label: string;
  detail?: string;
  icon?: IconComponent;
  /** Greyed out, with the reason as the detail. */
  disabled?: boolean;
  actions?: FindItem[];
  run: () => void;
}

export interface FindSection {
  id: "hosts" | "actions" | "pages" | "settings" | "commands" | string;
  label: string;
  items: FindItem[];
}
