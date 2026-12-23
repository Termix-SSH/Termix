import type { PluginHostRecord, IconComponent } from "./hosts.js";
import type { ShellApi } from "./shell.js";
import type { ComponentType } from "react";

/** A problem shown as the host row's status dot. */
interface HostDot {
  tone: "bad" | "warn";
  label: string;
}

/** How a data value is colored. "default" uses the accent. */
export type DataTone = "default" | "good" | "warn" | "bad" | "muted";

/** The kinds of data value the shell can draw. */
export type DataShape = "bars" | "stat" | "badge" | "dot" | "text" | "icon";

/**
 * How a badge is drawn: "outline" (the default), "filled" in its color, or
 * "icon" with only the icon and the label as its tooltip. Termix 26.11.3.
 */
export type DataBadgeVariant = "outline" | "filled" | "icon";

export interface DataBar {
  label: string;
  /** 0 to 1, or null when not known. Bars warn from 0.7 and turn bad from 0.9 unless a tone is given. */
  value: number | null;
  tone?: DataTone;
  /** Short text after the percent, like "2/8 GiB". */
  detail?: string;
}

export interface DataStat {
  label: string;
  value: string | number | null;
  unit?: string;
  tone?: DataTone;
  tooltip?: string;
}

/**
 * A small value the shell draws for a plugin: usage bars, numbers, a badge,
 * a dot or a line of text. Plain JSON only. `actionId` must be one of the
 * plugin's own actions; it runs with the row's context on click. Plugin API
 * 2.6.
 */
export type DataValue =
  | { shape: "bars"; items: DataBar[] }
  | { shape: "stat"; items: DataStat[] }
  | {
      shape: "badge";
      label: string;
      tone?: DataTone;
      tooltip?: string;
      actionId?: string;
      /** A Lucide icon name, like "KeyRound". Termix 26.11.3. */
      icon?: string;
      /**
       * A color as #rgb or #rrggbb, used instead of the tone. The shell mixes
       * it with the theme so it stays readable. Termix 26.11.3.
       */
      color?: string;
      variant?: DataBadgeVariant;
    }
  | { shape: "dot"; tone: DataTone; label: string }
  | {
      shape: "text";
      text: string;
      tone?: DataTone;
      tooltip?: string;
      actionId?: string;
      /** A Lucide icon name before the text. Termix 26.11.3. */
      icon?: string;
      /** A color as #rgb or #rrggbb, used instead of the tone. Termix 26.11.3. */
      color?: string;
    }
  | {
      /**
       * A host's leading icon, for registerHostIcon. Needs one of icon, image
       * or text. Termix 26.12.0.
       */
      shape: "icon";
      /** A Lucide icon name, like "Server". */
      icon?: string;
      /**
       * A data: URL of a PNG, JPEG, GIF, WebP or SVG picture, base64, up to
       * 64 KB. Links to other sites are dropped.
       */
      image?: string;
      /** Up to 3 characters, drawn when there is no icon or image. */
      text?: string;
      /** A color as #rgb or #rrggbb for the icon or text. */
      color?: string;
      tooltip?: string;
      /** A small mark in the corner, like a state. */
      corner?: { icon?: string; tone?: DataTone; color?: string };
    };

/** What a data hook returns: one value, several drawn in order, or null for nothing. */
export type DataResult = DataValue | DataValue[] | null | undefined;

export interface HostBadgeContribution {
  id: string;
  when: (host: PluginHostRecord) => boolean;
  /**
   * Drawn as is on the row. In-page plugins only; prefer `useValue`, which
   * also works from a frame.
   */
  component?: ComponentType<{ host: PluginHostRecord }>;
  /**
   * A hook returning a badge, dot or text value for the host, or null. The
   * shell draws it, so it costs no frame. Plugin API 2.6.
   */
  useValue?: (host: PluginHostRecord) => DataResult;
  /**
   * A hook that returns a problem or null. Core 26.11.1 to 26.12 drew it as a
   * dot on the host row. Core 27.1+ accepts it and draws nothing.
   */
  useDot?: (host: PluginHostRecord) => HostDot | null;
  /** Lower comes first. Ties sort by id. */
  order?: number;
}

/**
 * Something drawn for one host from plain values. `useValue` returns the
 * value (Plugin API 2.6); `component` is for in-page plugins only and is
 * refused in a frame.
 */
interface HostDataContribution {
  id: string;
  when: (host: PluginHostRecord) => boolean;
  useValue?: (host: PluginHostRecord) => DataResult;
  component?: ComponentType<{ host: PluginHostRecord }>;
  /** Lower comes first. Ties sort by id. */
  order?: number;
}

/** The dot that shows a host's status on its row: a dot, badge or text value. */
export type HostStatusIndicatorContribution = HostDataContribution;

/**
 * A host's leading icon: `useValue` returns an `{ shape: "icon" }` value or
 * null. Layouts draw it left of the host's name; the first plugin by order
 * with a value wins. Works from a frame. Termix 26.12.0.
 */
export interface HostIconContribution {
  id: string;
  when: (host: PluginHostRecord) => boolean;
  useValue: (host: PluginHostRecord) => DataResult;
  /** Lower comes first. Ties sort by id. */
  order?: number;
}

/** A control in the host editor's toolbar: a badge or text value, clickable with `actionId`. */
export type HostEditorToolbarItemContribution = HostDataContribution;

/** Something inside a host, like a container or a guest, listed under it in a host tree. */
interface HostTreeChild {
  /** Unique within this plugin's list for the host. */
  id: string;
  label: string;
  /** A short second line, like an image or an IP. */
  detail?: string;
  kind?: "container" | "vm" | "lxc" | "pod" | "other";
  state?: "running" | "stopped" | "paused" | "unknown";
  /** The tab a click opens on the parent host. */
  tabType: string;
  /** Passed as the tab's data, so the tab can show this item. Plain JSON only. */
  data?: Record<string, unknown>;
}

interface HostTreeChildrenResult {
  items: HostTreeChild[];
  loading?: boolean;
  error?: string;
}

/**
 * Lists what lives inside a host for layouts that draw a host tree. The hook
 * only runs while a layout shows the host expanded, so it may load data.
 * Works from a frame. Plugin API 2.9, core 26.11.3.
 */
export interface HostTreeChildrenContribution {
  id: string;
  /** A heading for the group when the tree shows one. */
  titleKey?: string;
  when: (host: PluginHostRecord) => boolean;
  useChildren: (host: PluginHostRecord) => HostTreeChildrenResult | null;
  /** Lower comes first. Ties sort by id. */
  order?: number;
}

interface HostSectionProps {
  host: PluginHostRecord;
  isVisible: boolean;
  shell: ShellApi;
}

export interface HostSectionContribution {
  /** Declare it in manifest contributes.hostSections too. */
  id: string;
  titleKey: string;
  /** Lower sorts first. */
  order?: number;
  when?: (host: PluginHostRecord) => boolean;
  component: ComponentType<HostSectionProps>;
}

export interface HostContextMenuItemContribution {
  id: string;
  titleKey: string;
  icon?: IconComponent;
  when: (host: PluginHostRecord) => boolean;
  run: (host: PluginHostRecord, shell: ShellApi) => void;
}
