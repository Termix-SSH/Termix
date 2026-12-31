import i18n from "i18next";

type Strings = Record<string, unknown>;

/** Later strings of each feature that is here already, by feature id. */
const laterStrings = new Map<string, Strings>();

/**
 * What a feature got before its first strings. They are read from its
 * namespace, which i18next would take for loaded if these made it first.
 */
export const laterStringsOf = (id: string): Strings[] => {
  const strings = laterStrings.get(id);
  return strings ? [strings] : [];
};

/**
 * Adds English strings that came with a later screen, of core or of one
 * feature. The web build calls it (scripts/vite-locale-split.mjs). Translated
 * languages load their whole file, so only English is split.
 */
export function addEnglish(feature: string | null, strings: Strings): void {
  // The app has started i18next long before such a screen loads. A test that
  // never starts it reads keys, so there is nothing to add to.
  if (!i18n.store) return;
  const add = (namespace: string, bundle: Strings) =>
    i18n.addResourceBundle("en", namespace, bundle, true, false);
  if (feature === null) add("translation", strings);
  else {
    add("translation", { features: { [feature]: strings } });
    laterStrings.set(feature, strings);
    if (i18n.hasResourceBundle("en", feature)) add(feature, strings);
  }
}
