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

  it("plugin-capabilities adds names with a colon in them", async () => {
    const title = () =>
      i18n.t("plugins.capabilities.ssh:connect.title", {
        nsSeparator: false,
        defaultValue: "none",
      });
    expect(title()).toBe("none");
    await import("../../i18n/parts/plugin-capabilities.ts");
    expect(title()).toBe("Run commands on your servers");
  });

  it("keeps the strings core shows before a screen loads", () => {
    expect(i18n.exists("diagnostics.slowBoot")).toBe(true);
    expect(i18n.exists("plugins.manager.browsePlugins")).toBe(true);
    expect(i18n.exists("plugins.manager.developer.title")).toBe(true);
  });
});
