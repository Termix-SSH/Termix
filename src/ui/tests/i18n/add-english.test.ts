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

  it.each(["before", "after"])(
    "a feature's later strings reach its own namespace %s its first ones",
    async (when) => {
      const { default: i18n, featureStrings } = await import("@/i18n/i18n");
      const { addEnglish } = await import("@/i18n/add-english");
      const id = "ssh-terminal";
      const late = () => addEnglish(id, { s58: { late: "Late" } });
      if (when === "before") late();
      i18n.addResourceBundle("en", id, await featureStrings(id, "en"));
      if (when === "after") late();
      const t = i18n.getFixedT("en", id);
      expect(t("s58.late")).toBe("Late");
      expect(i18n.exists(`features.${id}.s58.late`)).toBe(true);
      expect(
        Object.keys(i18n.getResourceBundle("en", id)).length,
      ).toBeGreaterThan(5);
    },
  );
});
