import type { ShellApi, PluginTabRecord } from "./shell.js";
import type { IconComponent, PluginHostRecord } from "./hosts.js";
import type { TabHandle } from "./contributions.js";
import type { DataShape, DataResult } from "./host-data.js";
import type { ComponentType } from "react";

export interface DashboardCardProps {
  isVisible: boolean;
  shell: ShellApi;
  /** This tile's settings, for cards with `entries`. Empty otherwise. Core 26.11.1+. */
  config?: Record<string, unknown>;
  /** Saves this tile's settings. Keep it small, it is stored in one line. */
  setConfig?: (config: Record<string, unknown>) => void;
  /** True while the user is arranging the dashboard. */
  editMode?: boolean;
}

/** One tile a card with `entries` offers in the dashboard's add list. */
interface DashboardCardEntry {
  /** Stable within the card, used to mark entries already placed. */
  key: string;
  title: string;
  description?: string;
  /** Group heading in the add list. Defaults to the card title. */
  group?: string;
  kind?: "card" | "chart" | "signal" | "action" | "resource" | "session";
  /** Passed back as `config`. */
  config: Record<string, unknown>;
  defaultSize?: { w: number; h?: number | null };
}

export interface DashboardCardContribution {
  /** Must be declared in manifest contributes.dashboardCards. */
  id: string;
  titleKey: string;
  defaultHeight?: number;
  /** Which column a preset places this card in by default. Defaults to "main". */
  defaultPanel?: "main" | "side";
  /**
   * "framed" draws a titled header over the card, "bare" lets it run edge to
   * edge, for a strip of numbers. Defaults to "framed".
   */
  frame?: "framed" | "bare";
  /** Size on the 12 column dashboard grid when added. Core 26.11.1+. */
  defaultSize?: { w: number; h?: number | null };
  /**
   * Lets the card be placed many times, once per entry, each with its own
   * `config`. Titles come back already translated. Core 26.11.1+.
   */
  entries?: (language: string) => Promise<DashboardCardEntry[]>;
  component: ComponentType<DashboardCardProps>;
}

/**
 * One item in a named list another plugin reads (app.registerExtension). The
 * reading plugin owns the point id and the item shape. Components go under
 * `components` so core can scope them to the registering plugin.
 */
export interface ExtensionContribution {
  id: string;
  /** Set by core to the registering plugin's id; a plugin never sets this itself. */
  pluginId?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each point has its own props
  components?: Record<string, ComponentType<any>>;
  [key: string]: unknown;
}

export interface SettingsComponentProps {
  pluginId: string;
  values: Record<string, unknown>;
  setValue: (key: string, value: unknown) => void;
  /** Shows another setting as this and locks it, when the server decides it. */
  lockValue?: (key: string, value: unknown) => void;
  running: boolean;
}

/** What a companion starts with. Read from the plugin's own settings. */
export interface CompanionDefaults {
  /** Open by itself the first time a matching tab shows. */
  open?: boolean;
  side?: "left" | "right" | "bottom";
  /** Pixels of width, or height at the bottom. */
  size?: number;
  /** Show the edge button that opens and closes it. Default true. */
  edgeButton?: boolean;
}

/** A panel a tab type can show beside it, for a picker. */
export interface CompanionInfo {
  /** The id registerCompanionLayout's hidden and order lists use. */
  id: string;
  titleKey: string;
  icon?: IconComponent;
}

/** How a host wants the panel bar beside a tab. */
export interface CompanionLayout {
  /** False removes the bar and its panels. */
  enabled?: boolean;
  /** Where a panel opens until the user moves it. */
  side?: "left" | "right" | "bottom";
  /** Companion ids in bar order. */
  order?: string[];
  /** Companion ids left out. */
  hidden?: string[];
}

export interface CompanionProps {
  /** The tab it sits beside. */
  tab: PluginTabRecord;
  host?: PluginHostRecord;
  /** The host in the shape the connection APIs take. */
  sshHost?: Record<string, unknown>;
  /** The tab's surface handle (see TabHandle), read at call time. */
  getHandle: () => TabHandle | null;
  side: "left" | "right" | "bottom";
  /** False while the tab is in the background or the panel is closed. */
  isVisible: boolean;
  close: () => void;
  setSide: (side: "left" | "right" | "bottom") => void;
}

export interface CompanionOptions {
  icon?: IconComponent;
  titleKey?: string;
  order?: number;
  /** Tab types it applies to. Any tab with a host when empty. */
  tabTypes?: string[];
  when?: (tab: PluginTabRecord, host?: PluginHostRecord) => boolean;
  /**
   * A hook returning the starting state. It runs in the plugin's scope, so it
   * can read the plugin's settings.
   */
  useDefaults?: () => CompanionDefaults;
}

export type ActionHandler = (...args: never[]) => unknown;

export interface ActionSlotDefinition {
  id: string;
  /** Contribution kinds the slot renders: "button", "component", "data". */
  accepts: string[];
  /** For "data": the shapes the owner draws. Others are dropped. */
  shapes?: DataShape[];
  /**
   * For "data": what a row stands for, so contributors know their row key.
   * Draw the slot with DataSlot from @termix-ssh/plugin-sdk/ui.
   */
  rows?: "host" | "tab" | "credential";
  /**
   * How a component from a framed plugin sizes itself in this slot: "inline"
   * as wide and tall as its content (row items, badges), "bar" as wide as its content and as
   * tall as the bar it sits in (tab bar buttons), "content" full
   * width, "fill" the whole box, "overlay" the whole box, see-through and
   * only clickable while the part draws something (prompts over a terminal).
   * Left out, the shell guesses from the id.
   */
  fit?: "inline" | "bar" | "content" | "fill" | "overlay";
}

export interface SlotContribution {
  actionId: string;
  titleKey: string;
  /**
   * Secondary text, for slots that show one. The onboarding.* slots that
   * used it are deprecated: use registerOnboardingStep. The feature and
   * workflow card slots are no longer shown.
   */
  descriptionKey?: string;
  icon?: IconComponent;
  kind?: "button" | "component" | "data" | string;
  /** For kind "component". Receives the slot owner's props. */
  component?: ComponentType<Record<string, unknown>>;
  /**
   * For kind "data": a hook run once per row on screen with the owner's
   * context and the row key (host id or tab id). Return plain values and the
   * shell draws them; in a framed plugin it runs in the background frame, so
   * a row costs no iframe. Context values are plain JSON; a `host` in it is
   * the plugin's own host record, looked up by id. Plugin API 2.6.
   */
  useValue?: (context: Record<string, unknown>, rowKey: string) => DataResult;
  /** Extra condition on top of the action's permission. */
  when?: (context: Record<string, unknown>) => boolean;
  order?: number;
}
