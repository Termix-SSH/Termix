import { describe, expect, it } from "vitest";
import {
  defaultUiPreferences,
  PRESETS,
  resolveArea,
  resolvePluginArea,
  sanitizeUiOverrides,
  sanitizeUiPreferences,
  UI_PREFERENCES_VERSION,
} from "@/types/ui-preferences";
import { LEGACY_SEEN } from "@/types/onboarding";
import {
  decodeOverviewLine,
  sanitizeOverviewLayouts,
} from "@/types/overview-layout";

describe("defaultUiPreferences", () => {
  it("starts every user on balanced with no overrides", () => {
    const defaults = defaultUiPreferences();
    expect(defaults.preset).toBe("balanced");
    expect(defaults.overrides).toEqual({});
    expect(defaults.onboarding).toEqual({
      seen: {},
      completedAt: null,
      skipped: false,
      baselinePending: false,
    });
  });
});

describe("sanitizeUiPreferences", () => {
  it("returns defaults for non-object input", () => {
    expect(sanitizeUiPreferences(null)).toEqual(defaultUiPreferences());
    expect(sanitizeUiPreferences(undefined)).toEqual(defaultUiPreferences());
    expect(sanitizeUiPreferences("nope")).toEqual(defaultUiPreferences());
  });

  it("round-trips a fully valid preferences object", () => {
    const valid = {
      version: UI_PREFERENCES_VERSION,
      preset: "simple" as const,
      overrides: { hostList: { density: "compact" as const, showTags: true } },
      onboarding: {
        seen: { welcome: 1, "remote-desktop:guacd": 2 },
        completedAt: "2026-01-01T00:00:00.000Z",
        skipped: false,
        baselinePending: false,
      },
    };
    expect(sanitizeUiPreferences(valid)).toEqual(valid);
  });

  it("falls back to the default preset for an unknown value", () => {
    expect(sanitizeUiPreferences({ preset: "ultra" }).preset).toBe("balanced");
  });

  it("always stamps the current version regardless of input", () => {
    expect(sanitizeUiPreferences({ version: 999 }).version).toBe(
      UI_PREFERENCES_VERSION,
    );
  });

  it("ignores a malformed onboarding block", () => {
    expect(sanitizeUiPreferences({ onboarding: "done" }).onboarding).toEqual({
      seen: {},
      completedAt: null,
      skipped: false,
      baselinePending: false,
    });
  });

  it("migrates the old completedVersion shape to the legacy seen map", () => {
    const onboarding = sanitizeUiPreferences({
      onboarding: { completedVersion: 2, completedAt: null, skipped: true },
    }).onboarding;
    expect(onboarding.seen).toEqual(LEGACY_SEEN);
    expect(onboarding.baselinePending).toBe(true);
    expect(onboarding.skipped).toBe(true);
  });

  it("treats an old never-completed shape as new", () => {
    expect(
      sanitizeUiPreferences({ onboarding: { completedVersion: 0 } }).onboarding
        .seen,
    ).toEqual({});
  });
});

describe("sanitizeUiOverrides", () => {
  it("drops unknown areas and unknown keys", () => {
    const result = sanitizeUiOverrides({
      notAnArea: { density: "compact" },
      hostList: { density: "compact", notAKnob: 42 },
    });
    expect(result).toEqual({ hostList: { density: "compact" } });
  });

  it("drops invalid values but keeps the valid siblings", () => {
    const result = sanitizeUiOverrides({
      hostList: {
        density: "enormous",
        showTags: "yes",
        showResourceBars: true,
      },
    });
    expect(result).toEqual({ hostList: { showResourceBars: true } });
  });
  it("drops the retired homepage area", () => {
    expect(sanitizeUiOverrides({ homepage: { enabledWidgets: null } })).toEqual(
      {},
    );
  });

  it("filters non-strings out of string arrays instead of rejecting them", () => {
    const result = sanitizeUiOverrides({
      rail: { hiddenTabs: ["serial", 7, null, "history"] },
    });
    expect(result.rail?.hiddenTabs).toEqual(["serial", "history"]);
  });
});

describe("resolveArea", () => {
  it("returns preset values when there are no overrides", () => {
    const prefs = { ...defaultUiPreferences(), preset: "simple" as const };
    expect(resolveArea(prefs, "hostList")).toEqual(PRESETS.simple.hostList);
  });

  it("layers overrides on top of the preset", () => {
    const prefs = {
      ...defaultUiPreferences(),
      preset: "simple" as const,
      overrides: { hostList: { showTags: true } },
    };
    const resolved = resolveArea(prefs, "hostList");
    expect(resolved.showTags).toBe(true);
    expect(resolved.trayTrigger).toBe(PRESETS.simple.hostList.trayTrigger);
  });

  it("re-bases custom on balanced", () => {
    const prefs = {
      ...defaultUiPreferences(),
      preset: "custom" as const,
      overrides: { hostList: { density: "compact" as const } },
    };
    const resolved = resolveArea(prefs, "hostList");
    expect(resolved.density).toBe("compact");
    expect(resolved.trayTrigger).toBe(PRESETS.balanced.hostList.trayTrigger);
  });
});

describe("PRESETS.balanced", () => {
  it("shows the connect bar and starts the add host form short", () => {
    expect(PRESETS.balanced.hostList).toEqual({
      density: "comfortable",
      showTags: true,
      showResourceBars: true,
      showStatusStripes: true,
      trayTrigger: "actionsOnly",
      rowActions: "full",
    });
    expect(PRESETS.balanced.rail.hiddenTabs).toEqual([]);
    expect(PRESETS.balanced.hostEditor.mode).toBe("simple");
    expect(PRESETS.advanced.hostList.trayTrigger).toBe("always");
    expect(PRESETS.advanced.hostEditor.mode).toBe("full");
  });

  it("keeps core's basics in Simple and hides plugin rail items that do not opt in", () => {
    expect(PRESETS.simple.rail.hiddenTabs).not.toContain("hosts");
    expect(PRESETS.simple.rail.hiddenTabs).not.toContain("connections");
    expect(PRESETS.simple.rail.hidePluginItems).toBe(true);
    expect(PRESETS.balanced.rail.hidePluginItems).toBeFalsy();
  });

  it("leaves the wide dashboard cards off by default in every preset", () => {
    // network_graph and homepage_preview overflow the dashboard width when
    // enabled up front. They stay in the Add card tray instead.
    for (const preset of ["simple", "balanced", "advanced"] as const) {
      expect(PRESETS[preset].dashboard.enabledCards).not.toContain(
        "network_graph",
      );
      expect(PRESETS[preset].dashboard.enabledCards).not.toContain(
        "homepage_preview",
      );
    }
  });
});

describe("plugin areas", () => {
  it("drops 2.8 area names, even from an old version", () => {
    const upgraded = sanitizeUiPreferences({
      version: 1,
      preset: "balanced",
      overrides: {
        docker: { containerLayout: "table" },
        hostMetrics: { columns: 2 },
      },
    });
    expect(upgraded.overrides).toEqual({});
  });

  it("resolves a plugin area from its presets and the user's overrides", () => {
    const presets = {
      simple: { columns: 1 },
      balanced: { columns: 3 },
      advanced: { columns: 4 },
    };
    const preferences = sanitizeUiPreferences({
      preset: "advanced",
      overrides: { "plugin:host-metrics": { columns: 2 } },
    });
    expect(resolvePluginArea(preferences, "host-metrics", presets)).toEqual({
      columns: 2,
    });
    expect(resolvePluginArea(preferences, "docker", presets)).toEqual({
      columns: 4,
    });
  });

  it("keeps only plain values in a plugin area", () => {
    const { overrides } = sanitizeUiPreferences({
      overrides: {
        "plugin:docker": { ok: "card", nested: { no: 1 }, list: ["a", 2] },
        "plugin:Bad_Id": { x: 1 },
      },
    });
    expect(overrides).toEqual({ "plugin:docker": { ok: "card" } });
  });
});

describe("areas that moved into plugins", () => {
  it("drops the old names", () => {
    expect(
      sanitizeUiOverrides({
        terminal: { toolbarDensity: "icon" },
        fileManager: { viewMode: "list" },
      }),
    ).toEqual({});
  });
});

describe("overview layouts", () => {
  it("keeps valid lines and host layouts and drops the rest", () => {
    const prefs = sanitizeUiPreferences({
      overview: {
        layout: ["status|0|0|4|200", "status|4|0|4|200", "x y|0|0|4|200"],
        hosts: { "9": [], abc: ["notes|0|0|4|300"], "10": "nope" },
      },
    });
    expect(prefs.overview).toEqual({
      layout: ["status|0|0|4|200"],
      hosts: { "9": [] },
    });
  });

  it("clamps sizes into the grid", () => {
    expect(decodeOverviewLine("cpu|11|-5|20|1")).toEqual({
      id: "cpu",
      x: 0,
      y: 0,
      w: 12,
      h: 48,
    });
    expect(decodeOverviewLine("cpu|1|2|3")).toBeNull();
  });

  it("drops an empty or broken overview block", () => {
    expect(sanitizeOverviewLayouts({})).toBeUndefined();
    expect(sanitizeOverviewLayouts([])).toBeUndefined();
    expect(sanitizeUiPreferences({ overview: null }).overview).toBeUndefined();
  });
});
