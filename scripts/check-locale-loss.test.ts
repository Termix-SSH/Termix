import { describe, expect, it } from "vitest";
import { lostKeys, pluralForms, textMap } from "./check-locale-loss.mjs";

describe("check-locale-loss", () => {
  const oldEn = { a: { save: "Save", count_one: "{{count}} host" } };
  const oldDe = { a: { save: "Speichern", count_one: "{{count}} Host" } };
  const before = textMap(oldEn, oldDe);

  it("finds a moved key that lost its text", () => {
    const en = { features: { x: { save: "Save" } } };
    expect(lostKeys(en, {}, before)).toEqual(["features.x.save"]);
  });

  it("accepts a value kept equal to the English", () => {
    const en = { b: { save: "Save" } };
    expect(lostKeys(en, { b: { save: "Save" } }, before)).toEqual([]);
  });

  it("skips plural forms the language does not use", () => {
    const en = { b: { count_one: "{{count}} host" } };
    expect(lostKeys(en, {}, before, pluralForms("ja_JP"))).toEqual([]);
    expect(lostKeys(en, {}, before, pluralForms("de_DE"))).toEqual([
      "b.count_one",
    ]);
  });
});
