import i18n, { type BackendModule, type ResourceKey } from "i18next";
import { initReactI18next } from "react-i18next";

import enTranslation from "virtual:termix-en";
import enFeatureFiles from "virtual:termix-en-features";
import { saveLocal } from "@/lib/local-storage";
import { laterStringsOf } from "./add-english";
import { applyDocumentLanguage, isolateValue } from "./direction";
import { TRANSLATED_LANGUAGES } from "./languages";

type LocaleModule = { default: ResourceKey };

/** i18n code -> translated file name, shared by core and plugin locales. */
export const LOCALE_FILES: Record<string, string> = Object.fromEntries(
  TRANSLATED_LANGUAGES.map(({ code, file }) => [code, file]),
);

const translatedFiles = import.meta.glob<LocaleModule>(
  "../locales/translated/*.json",
);

const localeLoaders: Record<string, () => Promise<LocaleModule>> =
  Object.fromEntries(
    Object.entries(LOCALE_FILES).map(([code, file]) => [
      code,
      () => {
        const load = translatedFiles[`../locales/translated/${file}.json`];
        return load ? load() : Promise.reject(new Error(`no ${file}`));
      },
    ]),
  );

/**
 * A built-in feature's English strings, from their own chunk. They also go
 * into core's namespace, where a few core screens read features.<id> keys.
 */
async function englishFeatureStrings(id: string): Promise<ResourceKey | null> {
  const load = Object.hasOwn(enFeatureFiles, id) ? enFeatureFiles[id] : null;
  if (!load) return null;
  try {
    const strings = (await load()).default as ResourceKey;
    i18n.addResourceBundle(
      "en",
      CORE_NAMESPACE,
      { features: { [id]: strings } },
      true,
      false,
    );
    return strings;
  } catch {
    return null;
  }
}

/**
 * A built-in feature's strings: the features.<id> part of core's own
 * locale file, so its old plugin namespace keeps working.
 */
export async function featureStrings(
  id: string,
  file: string,
): Promise<ResourceKey | null> {
  const pick = (data: unknown): ResourceKey | null => {
    const value = (data as { features?: Record<string, unknown> } | null)
      ?.features?.[id];
    return value && typeof value === "object" ? (value as ResourceKey) : null;
  };
  if (file === "en") return englishFeatureStrings(id);
  const load = translatedFiles[`../locales/translated/${file}.json`];
  if (!load) return null;
  try {
    return pick((await load()).default);
  } catch {
    return null;
  }
}

/**
 * Loads a plugin namespace. Set by the plugin loader; until then a plugin
 * namespace resolves to nothing and keys fall back to core.
 */
type PluginLocaleResolver = (
  namespace: string,
  language: string,
  file: string,
) => Promise<ResourceKey | null>;

let pluginLocaleResolver: PluginLocaleResolver | null = null;

export function setPluginLocaleResolver(
  resolver: PluginLocaleResolver | null,
): void {
  pluginLocaleResolver = resolver;
}

let laterEnglish: Promise<unknown> | null = null;

/**
 * Loads the English strings the first page load left out. Screens bring what
 * they need themselves; this is for the idle warm up, and for a name only
 * known while running, like one a server sent.
 */
export function loadLaterEnglish(): Promise<unknown> {
  laterEnglish ??= import("virtual:termix-en-later")
    .then((later) => later.default())
    .then(
      // Draws again what already showed a bare name.
      () => i18n.emit("loaded", {}),
      () => {
        laterEnglish = null;
      },
    );
  return laterEnglish;
}

const askedFeatures = new Set<string>();

/**
 * Loads a text that is not here. A screen can show the text of a feature that
 * never started on it, like the recording mark for the guest of a session.
 */
function loadMissingText(key: string): void {
  const id = /^features\.([\w-]+)\./.exec(key)?.[1];
  if (id && !askedFeatures.has(id)) {
    askedFeatures.add(id);
    void englishFeatureStrings(id).then(
      (strings) => strings && i18n.emit("loaded", {}),
    );
  }
  void loadLaterEnglish();
}

const supportedLngs = ["en", ...Object.keys(localeLoaders)];
const PENDING_LOGIN_LANGUAGE_KEY = "termix-pending-login-language";

/** Core strings. Each plugin gets a namespace named after its id. */
const CORE_NAMESPACE = "translation";

export function normalizeLanguageCode(language?: string | null): string {
  if (!language) return "en";

  const normalized = language.replaceAll("_", "-");
  if (supportedLngs.includes(normalized)) return normalized;

  const exactMatch = supportedLngs.find(
    (supported) => supported.toLowerCase() === normalized.toLowerCase(),
  );
  if (exactMatch) return exactMatch;

  const baseLanguage = normalized.split("-")[0].toLowerCase();
  if (supportedLngs.includes(baseLanguage)) return baseLanguage;

  // Regional variants we don't ship (es-MX, pt, sv) use the closest one we do.
  if (baseLanguage === "zh") {
    return /-(tw|hk|mo|hant)\b/i.test(normalized) ? "zh-TW" : "zh-CN";
  }
  if (baseLanguage === "nb" || baseLanguage === "nn") return "no";
  if (baseLanguage === "pt") return "pt-BR";
  return (
    supportedLngs.find((supported) =>
      supported.toLowerCase().startsWith(`${baseLanguage}-`),
    ) ?? "en"
  );
}

const localeBackend: BackendModule = {
  type: "backend",
  init: () => {},
  read: (language, namespace, callback) => {
    const normalizedLanguage = normalizeLanguageCode(language);

    if (namespace !== CORE_NAMESPACE) {
      const file =
        normalizedLanguage === "en" ? "en" : LOCALE_FILES[normalizedLanguage];
      if (!pluginLocaleResolver || !file) {
        callback(null, {});
        return;
      }
      pluginLocaleResolver(namespace, normalizedLanguage, file)
        .then((resources) => {
          callback(null, resources ?? {});
          // i18next lays these over the namespace a whole group at a time,
          // so what came with a later screen goes back in.
          if (normalizedLanguage === "en")
            for (const later of laterStringsOf(namespace))
              i18n.addResourceBundle("en", namespace, later, true, false);
        })
        .catch(() => callback(null, {}));
      return;
    }

    if (normalizedLanguage === "en") {
      callback(null, enTranslation);
      return;
    }

    const loadLocale = localeLoaders[normalizedLanguage];
    if (!loadLocale) {
      callback(null, enTranslation);
      return;
    }

    loadLocale()
      .then((module) => callback(null, module.default))
      .catch(() => callback(null, enTranslation));
  },
};

/** The language picked in this browser. The cookie covers a cleared storage. */
function storedLanguage(): string | null {
  try {
    return (
      localStorage.getItem("i18nextLng") ??
      /(?:^|;\s*)i18nextLng=([^;]+)/.exec(document.cookie)?.[1] ??
      null
    );
  } catch {
    return null;
  }
}

function storeLanguage(language: string): void {
  saveLocal("i18nextLng", language);
  try {
    document.cookie = `i18nextLng=${language}; path=/; SameSite=Strict`;
  } catch {
    // Cookies may be blocked; the pick then lasts until the page closes.
  }
}

// The html lang and dir follow the picked language. Set before React paints
// anything, and again on every change.
applyDocumentLanguage(normalizeLanguageCode(storedLanguage()));
i18n.on("languageChanged", (language) => {
  applyDocumentLanguage(normalizeLanguageCode(language));
  storeLanguage(language);
});

i18n
  .use(localeBackend)
  .use(initReactI18next)
  .init({
    lng: normalizeLanguageCode(storedLanguage()),
    supportedLngs,
    fallbackLng: "en",
    // A plugin's namespace falls back to core, so plugins keep using the
    // shared strings (common.*, hosts.*) without copying them.
    fallbackNS: CORE_NAMESPACE,
    debug: false,

    resources: {
      en: {
        translation: enTranslation,
      },
    },
    partialBundledLanguages: true,

    interpolation: {
      // React escapes. This only keeps a path in order in Arabic and Hebrew.
      escapeValue: true,
      escape: isolateValue,
    },

    parseMissingKeyHandler: (key: string, defaultValue?: string) => {
      if (defaultValue !== undefined) return defaultValue;
      if (import.meta.env.MODE !== "test") loadMissingText(key);
      return key;
    },

    react: {
      useSuspense: false,
      // Repaint when a plugin enabled later loads its strings.
      bindI18n: "languageChanged loaded",
    },
  });

export async function changeAppLanguage(language: string): Promise<string> {
  const normalizedLanguage = normalizeLanguageCode(language);
  await i18n.changeLanguage(normalizedLanguage);
  localStorage.setItem("i18nextLng", normalizedLanguage);
  return normalizedLanguage;
}

export function rememberLoginLanguage(language: string): string {
  const normalizedLanguage = normalizeLanguageCode(language);
  sessionStorage.setItem(PENDING_LOGIN_LANGUAGE_KEY, normalizedLanguage);
  return normalizedLanguage;
}

export function consumeLoginLanguage(): string | null {
  const language = sessionStorage.getItem(PENDING_LOGIN_LANGUAGE_KEY);
  sessionStorage.removeItem(PENDING_LOGIN_LANGUAGE_KEY);
  return language ? normalizeLanguageCode(language) : null;
}

export default i18n;
