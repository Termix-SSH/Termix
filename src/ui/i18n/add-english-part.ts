import i18n from "i18next";

/**
 * Adds core strings that ship with a screen instead of the first page load.
 * The key can be a path, like "plugins.manager".
 * Translated languages load their whole file, so only English needs it.
 */
export function addEnglishPart(
  key: string,
  strings: Record<string, unknown>,
): void {
  // The app has started i18next long before such a screen loads. A test that
  // never starts it reads keys, so there is nothing to add to.
  if (!i18n.store) return;
  const tree = key
    .split(".")
    .reduceRight<Record<string, unknown>>(
      (inner, name) => ({ [name]: inner }),
      strings,
    );
  i18n.addResourceBundle("en", "translation", tree, true, false);
}
