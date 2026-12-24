import { describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";

describe("English strings that load with their screen", () => {
  it.each([
    ["admin", "admin.usersCount_one"],
    ["host-sources", "hostSources.title"],
    ["known-hosts", "knownHosts.none"],
    ["connection-details", "connectionDetails.title"],
    ["theme-editor", "themeEditor.import"],
    ["diagnostics", "diagnostics.title"],
    ["plugin-manager", "plugins.manager.searchPlugins"],
    ["credentials", "credentials.addCredential"],
    ["own-settings", "settings.shortcuts.add"],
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

  it.each(["before", "after"])(
    "a feature's part reaches its own namespace when it comes %s the rest",
    async (when) => {
      vi.resetModules();
      const { default: fresh, featureStrings } = await import("@/i18n/i18n");
      const id = "ssh-terminal";
      const part = () => import("../../i18n/parts/terminal-look.ts");
      const rest = async () =>
        fresh.addResourceBundle("en", id, await featureStrings(id, "en"));
      if (when === "before") await part();
      expect(fresh.hasResourceBundle("en", id)).toBe(false);
      await rest();
      if (when === "after") await part();
      const t = fresh.getFixedT("en", id);
      expect(t("terminalLook.highlights")).not.toBe("terminalLook.highlights");
      expect(
        Object.keys(fresh.getResourceBundle("en", id)).length,
      ).toBeGreaterThan(5);
      fresh.removeResourceBundle("en", id);
    },
  );

  it("keeps the strings core shows before a screen loads", () => {
    expect(i18n.exists("admin.sectionUsers")).toBe(true);
    expect(i18n.exists("diagnostics.slowBoot")).toBe(true);
    expect(i18n.exists("plugins.manager.browsePlugins")).toBe(true);
    expect(i18n.exists("plugins.manager.developer.title")).toBe(true);
    expect(i18n.exists("settings.account.exportImport")).toBe(true);
    expect(i18n.exists("credentials.password")).toBe(true);
  });
});
