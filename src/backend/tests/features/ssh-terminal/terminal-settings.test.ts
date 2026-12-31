import { describe, expect, it } from "vitest";
import {
  activeHighlightRules,
  DEFAULT_HOST_TERMINAL_SETTINGS,
  MAX_HIGHLIGHT_PATTERN,
  MAX_HIGHLIGHT_RULES,
  readHighlightRules,
  hostSettingsFromTerminalConfig,
  readHostTerminalSettings,
  readUserSettings,
  resolveTerminalSettings,
} from "../../../../types/ssh-terminal/terminal-settings";

describe("hostSettingsFromTerminalConfig", () => {
  it("keeps behavior and drops what is not a terminal setting", () => {
    expect(
      hostSettingsFromTerminalConfig({
        autoMosh: true,
        fastScrollModifier: "ctrl",
        keepaliveInterval: 5,
      }),
    ).toEqual({ autoMosh: true, fastScrollModifier: "ctrl" });
  });

  it("drops values a select field would refuse", () => {
    expect(
      hostSettingsFromTerminalConfig({ bellStyle: "loud", cursorStyle: "bar" }),
    ).toEqual({ cursorStyle: "bar" });
  });

  it("reads nothing from garbage", () => {
    expect(hostSettingsFromTerminalConfig("{")).toEqual({});
  });
});

describe("resolveTerminalSettings", () => {
  it("runs with the host's values, which already follow its defaults", () => {
    const host = readHostTerminalSettings({ fontSize: 30, autoTmux: true });
    const resolved = resolveTerminalSettings(host);
    expect(resolved.fontSize).toBe(30);
    expect(resolved.autoTmux).toBe(true);
  });

  it("defaults echo and link clicks to concrete modes", () => {
    const resolved = resolveTerminalSettings(readHostTerminalSettings({}));
    expect(resolved.localEcho).toBe("auto");
    expect(resolved.linkClickBehavior).toBe("confirm");
  });

  it("closes the tab on exit unless the host keeps it open", () => {
    expect(DEFAULT_HOST_TERMINAL_SETTINGS.keepOpenOnExit).toBe(false);
    expect(hostSettingsFromTerminalConfig({ keepOpenOnExit: true })).toEqual({
      keepOpenOnExit: true,
    });
  });

  it("falls back to the built-in defaults", () => {
    expect(resolveTerminalSettings(null).theme).toBe(
      DEFAULT_HOST_TERMINAL_SETTINGS.theme,
    );
  });

  it("drops placeholder objects like { set: true } for cloudflareTunnelClientSecret and preserves strings", () => {
    expect(
      readHostTerminalSettings({
        cloudflareTunnelClientSecret: { set: true },
      }).cloudflareTunnelClientSecret,
    ).toBe("");
    expect(
      readHostTerminalSettings({
        cloudflareTunnelClientSecret: "actual-secret",
      }).cloudflareTunnelClientSecret,
    ).toBe("actual-secret");
  });
});

describe("readUserSettings", () => {
  it("types what it reads and drops broken saved themes", () => {
    expect(
      readUserSettings({
        customThemes: [{ id: "a", name: "A", colors: {} }, { id: 1 }],
        commandAutocomplete: "yes",
        zmodem: false,
      }),
    ).toEqual({
      customThemes: [{ id: "a", name: "A", colors: {} }],
      commandAutocomplete: false,
      pauseHistory: false,
      zmodem: false,
      rightClickAction: "copyPaste",
      ctrlVPaste: true,
      copyOnSelect: false,
      gpuRendering: true,
      inlineImages: true,
      screenReaderMode: false,
      highlights: [],
    });
  });

  it("reads the clipboard settings and refuses an unknown right click choice", () => {
    expect(
      readUserSettings({
        rightClickAction: "menu",
        ctrlVPaste: false,
        copyOnSelect: true,
      }),
    ).toMatchObject({
      rightClickAction: "menu",
      ctrlVPaste: false,
      copyOnSelect: true,
    });
    expect(
      readUserSettings({ gpuRendering: false, inlineImages: false }),
    ).toMatchObject({ gpuRendering: false, inlineImages: false });
    expect(readUserSettings({ rightClickAction: "x" }).rightClickAction).toBe(
      "copyPaste",
    );
  });
});

describe("highlight settings", () => {
  const rule = {
    id: "a",
    pattern: "ERROR",
    regex: false,
    matchCase: false,
    color: "red",
  };

  it("keeps good rules and drops the rest", () => {
    const rules = readHighlightRules([
      rule,
      { ...rule, id: "b", color: "pink" },
      { ...rule, id: "c", pattern: "" },
      { ...rule, id: "d", pattern: "x".repeat(MAX_HIGHLIGHT_PATTERN + 1) },
      "nope",
    ]);
    expect(rules.map((entry) => entry.id)).toEqual(["a"]);
    expect(readHighlightRules(JSON.stringify([rule]))).toHaveLength(1);
    expect(readHighlightRules("{")).toEqual([]);
    expect(
      readHighlightRules(
        Array.from({ length: MAX_HIGHLIGHT_RULES + 5 }, () => rule),
      ),
    ).toHaveLength(MAX_HIGHLIGHT_RULES);
  });

  it("puts a host's rules before the user's, or in their place", () => {
    const mine = { ...rule, id: "u" };
    const host = { ...rule, id: "h" };
    const ids = (replace: boolean) =>
      activeHighlightRules({ rules: [host], replace }, [mine]).map(
        (entry) => entry.id,
      );
    expect(ids(false)).toEqual(["h", "u"]);
    expect(ids(true)).toEqual(["h"]);
  });
});
