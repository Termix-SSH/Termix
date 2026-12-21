import { LEGACY_SEEN, sanitizeSeen } from "./onboarding.js";
import { sanitizeUserLook, type UserLook } from "../ui/theme/theme-file.js";
import {
  sanitizeLayout,
  sanitizePinnedPages,
  type StoredLayout,
} from "../ui/shell/layout/layout-settings.js";
import {
  sanitizeOverviewLayouts,
  type OverviewLayouts,
} from "./overview-layout.js";

/**
 * App-wide UI complexity preferences. Shared by the frontend UI preferences
 * context and the backend preferences endpoint (no framework imports, mirrors
 * ./host-sidebar-preferences.ts's dependency-free convention -- the backend's
 * NodeNext build cannot resolve the "@/" frontend path alias).
 *
 * The model stores the user's *intent* -- a preset plus the individual knobs
 * they have deliberately changed -- not a second copy of values other stores
 * already own. Areas whose knobs already live somewhere else (host sidebar
 * blob, user_preferences.hiddenRailTabs, a handful of localStorage keys) are
 * seeded from the preset when it changes; reads keep going to the existing
 * store. See applyPresetSideEffects on the frontend.
 *
 * "balanced" is the default. Host rows show their connect bar with edit and
 * share one click away, and the add host form starts short. Those two live in
 * stores that are only seeded when a preset is picked, so existing users keep
 * what they had until they pick one.
 */

/** 2: the docker and host metrics areas moved to their plugins. */
export const UI_PREFERENCES_VERSION = 3;

export type UiPreset = "simple" | "balanced" | "advanced" | "custom";

export type UiAreaKey =
  | "chrome"
  | "hostList"
  | "credentialList"
  | "rail"
  | "dashboard"
  | "hostEditor";

type UiDensity = "comfortable" | "compact";
type UiTrayTrigger = "always" | "hover" | "click" | "actionsOnly";
type UiRowActions = "essential" | "full";
type UiEmptyStateVerbosity = "minimal" | "guided";
type UiHostEditorMode = "simple" | "full";

export interface UiChromePreferences {
  showBreadcrumbs: boolean;
  showStatusBar: boolean;
  emptyStateVerbosity: UiEmptyStateVerbosity;
}

export interface UiHostListPreferences {
  density: UiDensity;
  showTags: boolean;
  showResourceBars: boolean;
  showStatusStripes: boolean;
  trayTrigger: UiTrayTrigger;
  rowActions: UiRowActions;
}

export interface UiCredentialListPreferences {
  density: UiDensity;
  showTags: boolean;
}

export interface UiRailPreferences {
  hiddenTabs: string[];
  /**
   * Also hide every plugin rail item that does not set simplePreset. Plugin
   * items are only known at runtime, so the preset cannot list them.
   */
  hidePluginItems?: boolean;
  /** Rail item ids in the user's order. Items not listed keep their place. */
  order?: string[];
}

export interface UiDashboardPreferences {
  enabledCards: string[];
}

export interface UiHostEditorPreferences {
  mode: UiHostEditorMode;
}

export interface UiAreaPreferences {
  chrome: UiChromePreferences;
  hostList: UiHostListPreferences;
  credentialList: UiCredentialListPreferences;
  rail: UiRailPreferences;
  dashboard: UiDashboardPreferences;
  hostEditor: UiHostEditorPreferences;
}

/** A plugin's own area, keyed "plugin:<id>", holding what it declared in contributes.uiPresets. */
export type UiPluginAreaKey = `plugin:${string}`;

export type UiOverrides = {
  [A in UiAreaKey]?: Partial<UiAreaPreferences[A]>;
} & { [key: UiPluginAreaKey]: Record<string, unknown> };

export interface UiOnboardingState {
  /** Step key to the highest version of that step the user was shown. */
  seen: Record<string, number>;
  /** When the first full run finished. Null means it never has. */
  completedAt: string | null;
  skipped: boolean;
  /**
   * Set for users carried over from the old single-version onboarding. The
   * client marks every plugin step that exists right now as seen without
   * showing it, then clears this.
   */
  baselinePending: boolean;
}

export interface UiPreferences {
  version: number;
  preset: UiPreset;
  overrides: UiOverrides;
  onboarding: UiOnboardingState;
  /** Density and the user's own theme. */
  look?: UserLook;
  /** The frame choices from Settings > Layout that differ from the default. */
  layout?: StoredLayout;
  /** Pins from before Hosts could be pinned. Read once, never written. */
  pinnedPages?: string[];
  /** Pages pinned at the top of the sidebar, in order. Missing means the defaults. */
  pagePins?: string[];
  /** Host Overview layouts, shared and per host. Missing means the default. */
  overview?: OverviewLayouts;
}

const PRESET_VALUES: UiPreset[] = ["simple", "balanced", "advanced", "custom"];

/**
 * Core rail views Simple keeps. Cutting all the way down to hosts+credentials
 * makes the app feel broken, so connections stays: it is where
 * troubleshooting starts. Plugin items opt in with simplePreset.
 */
const SIMPLE_RAIL_VISIBLE = ["hosts", "credentials", "connections"];

/** Core's hideable rail views, mirroring RAIL_ITEMS in sidebar/rail-items.ts. */
const CORE_HIDEABLE_RAIL_VIEWS = [
  "hosts",
  "credentials",
  "connections",
  "quick-connect",
];

const SIMPLE_HIDDEN_RAIL_TABS = CORE_HIDEABLE_RAIL_VIEWS.filter(
  (view) => !SIMPLE_RAIL_VISIBLE.includes(view),
);

/** Dashboard card ids, mirroring DASHBOARD_CARDS in ui/lib/theme.ts. */
const BALANCED_DASHBOARD_CARDS = [
  "fleet",
  "hosts",
  "recent_activity",
  "quick_actions",
];
// Only core's own cards: a plugin's cards are added from the Add card tray.
const ADVANCED_DASHBOARD_CARDS = [...BALANCED_DASHBOARD_CARDS];

export const PRESETS: Record<Exclude<UiPreset, "custom">, UiAreaPreferences> = {
  simple: {
    chrome: {
      showBreadcrumbs: false,
      showStatusBar: false,
      emptyStateVerbosity: "guided",
    },
    hostList: {
      density: "comfortable",
      showTags: false,
      showResourceBars: false,
      showStatusStripes: false,
      // "always" permanently renders the management row and resource bars,
      // which is the wall of buttons the issue calls intimidating.
      trayTrigger: "actionsOnly",
      rowActions: "essential",
    },
    credentialList: { density: "comfortable", showTags: false },
    rail: { hiddenTabs: SIMPLE_HIDDEN_RAIL_TABS, hidePluginItems: true },
    dashboard: {
      enabledCards: ["fleet", "hosts", "quick_actions"],
    },
    hostEditor: { mode: "simple" },
  },
  balanced: {
    chrome: {
      showBreadcrumbs: true,
      showStatusBar: true,
      emptyStateVerbosity: "minimal",
    },
    hostList: {
      density: "comfortable",
      showTags: true,
      showResourceBars: true,
      showStatusStripes: true,
      trayTrigger: "actionsOnly",
      rowActions: "full",
    },
    credentialList: { density: "comfortable", showTags: true },
    rail: { hiddenTabs: [] },
    dashboard: { enabledCards: BALANCED_DASHBOARD_CARDS },
    hostEditor: { mode: "simple" },
  },
  advanced: {
    chrome: {
      showBreadcrumbs: true,
      showStatusBar: true,
      emptyStateVerbosity: "minimal",
    },
    hostList: {
      density: "compact",
      showTags: true,
      showResourceBars: true,
      showStatusStripes: true,
      trayTrigger: "always",
      rowActions: "full",
    },
    credentialList: { density: "compact", showTags: true },
    rail: { hiddenTabs: [] },
    dashboard: { enabledCards: ADVANCED_DASHBOARD_CARDS },
    hostEditor: { mode: "full" },
  },
};

type FieldSpec =
  | { kind: "enum"; values: readonly string[] }
  | { kind: "bool" }
  | { kind: "int"; min: number; max: number }
  | { kind: "stringArray" };

/**
 * Field descriptors for every area knob. Unlike the flat sanitizers on the
 * sidebar preference blobs, overrides are a sparse two-level map, so one table
 * drives both levels instead of a ternary per field.
 */
const AREA_SPECS: {
  [A in UiAreaKey]: Record<keyof UiAreaPreferences[A] & string, FieldSpec>;
} = {
  chrome: {
    showBreadcrumbs: { kind: "bool" },
    showStatusBar: { kind: "bool" },
    emptyStateVerbosity: { kind: "enum", values: ["minimal", "guided"] },
  },
  hostList: {
    density: { kind: "enum", values: ["comfortable", "compact"] },
    showTags: { kind: "bool" },
    showResourceBars: { kind: "bool" },
    showStatusStripes: { kind: "bool" },
    trayTrigger: {
      kind: "enum",
      values: ["always", "hover", "click", "actionsOnly"],
    },
    rowActions: { kind: "enum", values: ["essential", "full"] },
  },
  credentialList: {
    density: { kind: "enum", values: ["comfortable", "compact"] },
    showTags: { kind: "bool" },
  },
  rail: {
    hiddenTabs: { kind: "stringArray" },
    order: { kind: "stringArray" },
    hidePluginItems: { kind: "bool" },
  },
  dashboard: {
    enabledCards: { kind: "stringArray" },
  },
  hostEditor: {
    mode: { kind: "enum", values: ["simple", "full"] },
  },
};

export const UI_AREA_KEYS = Object.keys(AREA_SPECS) as UiAreaKey[];

/** Returns undefined when the value fails its spec, so callers can drop it. */
function coerce(spec: FieldSpec, value: unknown): unknown | undefined {
  switch (spec.kind) {
    case "bool":
      return typeof value === "boolean" ? value : undefined;
    case "enum":
      return typeof value === "string" && spec.values.includes(value)
        ? value
        : undefined;
    case "int": {
      if (typeof value !== "number" || !Number.isFinite(value))
        return undefined;
      const rounded = Math.round(value);
      if (rounded < spec.min || rounded > spec.max) return undefined;
      return rounded;
    }
    case "stringArray":
      return Array.isArray(value)
        ? value.filter((v): v is string => typeof v === "string")
        : undefined;
  }
}

/**
 * Drops unknown areas, unknown keys and invalid values, then prunes areas that
 * ended up empty. The pruning matters: it keeps
 * Object.keys(overrides).length > 0 an honest "has customizations" check for
 * the settings UI rather than something that accumulates {hostList:{}} noise.
 */
const PLUGIN_AREA_PATTERN = /^plugin:[a-z][a-z0-9-]{0,63}$/;
const PLUGIN_AREA_MAX_KEYS = 32;

/**
 * A plugin area's values are only checked for shape: core does not know the
 * plugin's fields, and the plugin reads them against its own presets.
 */
function sanitizePluginArea(input: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!input || typeof input !== "object") return out;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (Object.keys(out).length >= PLUGIN_AREA_MAX_KEYS) break;
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key)) continue;
    if (
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value)) ||
      (typeof value === "string" && value.length <= 200)
    ) {
      out[key] = value;
    } else if (
      Array.isArray(value) &&
      value.length <= 100 &&
      value.every((item) => typeof item === "string" && item.length <= 200)
    ) {
      out[key] = [...value];
    }
  }
  return out;
}

export function sanitizeUiOverrides(input: unknown): UiOverrides {
  const out: Record<string, Record<string, unknown>> = {};
  if (!input || typeof input !== "object") return out as UiOverrides;

  const specsByArea = AREA_SPECS as unknown as Record<
    string,
    Record<string, FieldSpec>
  >;

  for (const [area, areaValue] of Object.entries(
    input as Record<string, unknown>,
  )) {
    if (PLUGIN_AREA_PATTERN.test(area)) {
      const bucket = sanitizePluginArea(areaValue);
      if (Object.keys(bucket).length > 0) out[area] = bucket;
      continue;
    }
    const specs = specsByArea[area];
    if (!specs || !areaValue || typeof areaValue !== "object") continue;

    const bucket: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(
      areaValue as Record<string, unknown>,
    )) {
      const spec = specs[key];
      if (!spec) continue;
      const value = coerce(spec, raw);
      if (value !== undefined) bucket[key] = value;
    }

    if (Object.keys(bucket).length > 0) out[area] = bucket;
  }

  return out as UiOverrides;
}

export function defaultOnboardingState(): UiOnboardingState {
  return {
    seen: {},
    completedAt: null,
    skipped: false,
    baselinePending: false,
  };
}

export function sanitizeOnboarding(input: unknown): UiOnboardingState {
  const defaults = defaultOnboardingState();
  if (!input || typeof input !== "object") return defaults;
  const obj = input as Record<string, unknown>;
  const completedAt =
    typeof obj.completedAt === "string" ? obj.completedAt : null;
  const skipped = typeof obj.skipped === "boolean" ? obj.skipped : false;

  // The old shape had a single completedVersion and no seen map.
  if (
    !("seen" in obj) &&
    typeof obj.completedVersion === "number" &&
    obj.completedVersion >= 1
  ) {
    return {
      seen: { ...LEGACY_SEEN },
      completedAt,
      skipped,
      baselinePending: true,
    };
  }

  return {
    seen: sanitizeSeen(obj.seen),
    completedAt,
    skipped,
    baselinePending: obj.baselinePending === true,
  };
}

export function defaultUiPreferences(): UiPreferences {
  return {
    version: UI_PREFERENCES_VERSION,
    preset: "balanced",
    overrides: {},
    onboarding: defaultOnboardingState(),
  };
}

export function sanitizeUiPreferences(input: unknown): UiPreferences {
  const defaults = defaultUiPreferences();
  if (!input || typeof input !== "object") return defaults;
  const obj = input as Record<string, unknown>;

  return {
    version: UI_PREFERENCES_VERSION,
    preset: PRESET_VALUES.includes(obj.preset as UiPreset)
      ? (obj.preset as UiPreset)
      : defaults.preset,
    overrides: sanitizeUiOverrides(obj.overrides),
    onboarding: sanitizeOnboarding(obj.onboarding),
    ...withLook(sanitizeUserLook(obj.look)),
    ...withLayout(sanitizeLayout(obj.layout)),
    ...withPinned(sanitizePinnedPages(obj.pinnedPages)),
    ...withPagePins(sanitizePinnedPages(obj.pagePins)),
    ...withOverview(sanitizeOverviewLayouts(obj.overview)),
  };
}

function withLayout(layout: StoredLayout | undefined): {
  layout?: StoredLayout;
} {
  return layout ? { layout } : {};
}

function withPinned(pinned: string[] | undefined): { pinnedPages?: string[] } {
  return pinned ? { pinnedPages: pinned } : {};
}

function withPagePins(pins: string[] | undefined): { pagePins?: string[] } {
  return pins ? { pagePins: pins } : {};
}

function withOverview(overview: OverviewLayouts | undefined): {
  overview?: OverviewLayouts;
} {
  return overview ? { overview } : {};
}

function withLook(look: UserLook | undefined): { look?: UserLook } {
  return look ? { look } : {};
}

/**
 * Effective values for one area: preset defaults with the user's overrides
 * layered on top. "custom" only labels a diverged state, so it re-bases on
 * balanced rather than carrying a fourth value table.
 */
export function resolveArea<A extends UiAreaKey>(
  preferences: UiPreferences,
  area: A,
): UiAreaPreferences[A] {
  const base =
    PRESETS[preferences.preset === "custom" ? "balanced" : preferences.preset][
      area
    ];
  const override = preferences.overrides[area];
  return override ? { ...base, ...override } : base;
}

/** The presets a plugin declares in contributes.uiPresets. */
export type UiPluginPresets = Record<
  Exclude<UiPreset, "custom">,
  Record<string, unknown>
>;

/** A plugin area's values: its preset for the user's level, then overrides. */
export function resolvePluginArea(
  preferences: UiPreferences,
  pluginId: string,
  presets: UiPluginPresets | undefined,
): Record<string, unknown> {
  const level =
    preferences.preset === "custom" ? "balanced" : preferences.preset;
  const base = presets?.[level] ?? {};
  const override = (
    preferences.overrides as Record<string, Record<string, unknown>>
  )[`plugin:${pluginId}`];
  return override ? { ...base, ...override } : { ...base };
}
