import { describe, expect, it, beforeEach, vi } from "vitest";

import {
  changeAppLanguage,
  consumeLoginLanguage,
  LOCALE_FILES,
  normalizeLanguageCode,
  rememberLoginLanguage,
} from "../../i18n/i18n";
import { LANGUAGES, TRANSLATED_LANGUAGES } from "../../i18n/languages";

describe("i18n language handling", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("normalizes persisted desktop language codes", () => {
    expect(normalizeLanguageCode("zh_CN")).toBe("zh-CN");
    expect(normalizeLanguageCode("pt_br")).toBe("pt-BR");
    expect(normalizeLanguageCode("EN-us")).toBe("en");
    expect(normalizeLanguageCode("unknown")).toBe("en");
  });

  it("maps regional variants to the closest shipped language", () => {
    expect(normalizeLanguageCode("es-MX")).toBe("es-ES");
    expect(normalizeLanguageCode("es")).toBe("es-ES");
    expect(normalizeLanguageCode("sv")).toBe("sv-SE");
    expect(normalizeLanguageCode("pt")).toBe("pt-BR");
    expect(normalizeLanguageCode("pt-AO")).toBe("pt-BR");
    expect(normalizeLanguageCode("zh")).toBe("zh-CN");
    expect(normalizeLanguageCode("zh-HK")).toBe("zh-TW");
    expect(normalizeLanguageCode("zh-Hant-TW")).toBe("zh-TW");
    expect(normalizeLanguageCode("nb-NO")).toBe("no");
    expect(normalizeLanguageCode("de-AT")).toBe("de");
    expect(normalizeLanguageCode("sk-SK")).toBe("sk");
  });

  it("ships a translated file for every listed language", () => {
    const files = new Set(
      Object.keys(import.meta.glob("../../locales/translated/*.json")).map(
        (path) => path.split("/").pop()?.replace(".json", ""),
      ),
    );
    for (const language of TRANSLATED_LANGUAGES) {
      expect(LOCALE_FILES[language.code]).toBe(language.file);
      expect(files.has(language.file), language.file).toBe(true);
    }
    expect(LANGUAGES[0]).toEqual({ code: "en", label: "English" });
    expect(LANGUAGES).toHaveLength(TRANSLATED_LANGUAGES.length + 1);
  });

  it("stores the normalized language after a successful switch", async () => {
    await expect(changeAppLanguage("zh_CN")).resolves.toBe("zh-CN");
    expect(localStorage.getItem("i18nextLng")).toBe("zh-CN");
  });

  it("keeps an explicit login language until preferences are hydrated", () => {
    expect(rememberLoginLanguage("zh_CN")).toBe("zh-CN");
    expect(consumeLoginLanguage()).toBe("zh-CN");
    expect(consumeLoginLanguage()).toBeNull();
  });
});

describe("English feature strings", () => {
  it("load per feature and also land under the core features key", async () => {
    const { default: i18n, featureStrings } = await import("../../i18n/i18n");
    const en = (await import("../../locales/en.json")).default as {
      features: Record<string, Record<string, unknown>>;
    };
    const id = Object.keys(en.features)[0];
    const strings = await featureStrings(id, "en");
    expect(strings).toEqual(en.features[id]);
    expect(i18n.getResourceBundle("en", "translation").features[id]).toEqual(
      en.features[id],
    );
  });

  it("give nothing for an unknown feature", async () => {
    const { featureStrings } = await import("../../i18n/i18n");
    expect(await featureStrings("no-such-feature", "en")).toBeNull();
    expect(await featureStrings("constructor", "en")).toBeNull();
  });

  it("draw again once the late ones load in a development build", async () => {
    const { default: i18n } = await import("../../i18n/i18n");
    const loaded = vi.fn();
    i18n.on("loaded", loaded);
    vi.stubEnv("MODE", "development");
    try {
      expect(i18n.t("name.only.known.while.running")).toBe(
        "name.only.known.while.running",
      );
      await vi.waitFor(() => expect(loaded).toHaveBeenCalled());
    } finally {
      vi.unstubAllEnvs();
      i18n.off("loaded", loaded);
    }
  });

  it("come in when another feature's screen shows one", async () => {
    const { default: i18n } = await import("../../i18n/i18n");
    await changeAppLanguage("en");
    const key = "features.session-recording.live.on";
    const loaded = vi.fn();
    i18n.on("loaded", loaded);
    vi.stubEnv("MODE", "development");
    try {
      expect(i18n.t(key)).toBe(key);
      await vi.waitFor(() => expect(loaded).toHaveBeenCalled());
      expect(i18n.t(key)).toBe("Recording");
    } finally {
      vi.unstubAllEnvs();
      i18n.off("loaded", loaded);
    }
  });
});
