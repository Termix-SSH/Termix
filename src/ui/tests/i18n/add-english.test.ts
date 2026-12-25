import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
});

describe("addEnglish", () => {
  it("adds core strings beside the ones already there", async () => {
    const { default: i18n } = await import("@/i18n/i18n");
    const { addEnglish } = await import("@/i18n/add-english");
    await i18n.changeLanguage("en");
    expect(i18n.exists("s58.late")).toBe(false);
    addEnglish(null, { s58: { late: "Late" } });
    expect(i18n.t("s58.late")).toBe("Late");
    expect(i18n.exists("common.save")).toBe(true);
  });

  it("keeps a feature's later strings however they race its first ones", async () => {
    const {
      default: i18n,
      featureStrings,
      setPluginLocaleResolver,
    } = await import("@/i18n/i18n");
    const { addEnglish } = await import("@/i18n/add-english");
    const id = "ssh-terminal";
    setPluginLocaleResolver((namespace, _language, file) =>
      featureStrings(namespace, file),
    );
    // Both in a group the first strings have too.
    addEnglish(id, { terminal: { s58Before: "Before" } });
    await i18n.loadNamespaces([id]);
    const t = i18n.getFixedT("en", id);
    const check = () => {
      expect(t("terminal.localShell")).toBe("Local terminal shell");
      expect(t("terminal.s58Before")).toBe("Before");
    };
    check();
    addEnglish(id, { s58: { after: "After" } });
    check();
    expect(t("s58.after")).toBe("After");
    expect(i18n.exists(`features.${id}.terminal.s58Before`)).toBe(true);
    // Loaded again, as when the list of plugins changes.
    await i18n.reloadResources(["en"], [id]);
    check();
  });
});
