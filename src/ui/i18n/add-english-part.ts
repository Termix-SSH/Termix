import i18n from "i18next";

/** Parts of a feature's strings that came with a screen, by feature id. */
const featureParts = new Map<string, Record<string, unknown>[]>();

/**
 * The parts a feature got before its own strings. They are read from its
 * namespace, which i18next would take for loaded if a part made it first.
 */
export const partsOfFeature = (id: string): Record<string, unknown>[] =>
  featureParts.get(id) ?? [];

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
  const nest = (names: string[]) =>
    names.reduceRight<Record<string, unknown>>(
      (inner, name) => ({ [name]: inner }),
      strings,
    );
  const names = key.split(".");
  i18n.addResourceBundle("en", "translation", nest(names), true, false);
  if (names[0] !== "features") return;
  const [, id, ...rest] = names;
  const part = nest(rest);
  featureParts.set(id, [...partsOfFeature(id), part]);
  if (i18n.hasResourceBundle("en", id))
    i18n.addResourceBundle("en", id, part, true, false);
}
