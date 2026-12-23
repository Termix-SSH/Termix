import { describe, expect, it } from "vitest";
import i18n from "@/i18n/i18n";

describe("English strings that load with their screen", () => {
  it.each([
    ["known-hosts", "knownHosts.none"],
    ["connection-details", "connectionDetails.title"],
    ["theme-editor", "themeEditor.import"],
    ["diagnostics", "diagnostics.title"],
    ["plugin-manager", "plugins.manager.searchPlugins"],
  ])("%s adds its strings", async (part, key) => {
    await i18n.changeLanguage("en");
    expect(i18n.exists(key)).toBe(false);
    await import(`../../i18n/parts/${part}.ts`);
    expect(i18n.exists(key)).toBe(true);
  });

  it("keeps the strings core shows before a screen loads", () => {
    expect(i18n.exists("diagnostics.slowBoot")).toBe(true);
    expect(i18n.exists("plugins.manager.browsePlugins")).toBe(true);
    expect(i18n.exists("plugins.manager.developer.title")).toBe(true);
  });
});
