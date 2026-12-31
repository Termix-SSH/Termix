import { describe, expect, it } from "vitest";
import en from "@/locales/en.json";

type Strings = Record<string, unknown>;

/** Core strings a feature's own section answers with a group instead. */
function shadowed(core: Strings, own: Strings, path = ""): string[] {
  return Object.entries(core).flatMap(([key, value]) => {
    const other = own[key];
    const name = path + key;
    if (value && typeof value === "object")
      return other && typeof other === "object"
        ? shadowed(value as Strings, other as Strings, `${name}.`)
        : [];
    return other && typeof other === "object" ? [name] : [];
  });
}

// A screen drawn inside a feature looks in the feature's section first, so a
// group there under the same name shows the raw key.
describe("feature strings", () => {
  it("never hide a core string behind a group", () => {
    const { features, ...core } = en;
    const hidden = Object.entries(features).flatMap(([id, own]) =>
      shadowed(core, own as Strings).map((name) => `${id}: ${name}`),
    );
    expect(hidden).toEqual([]);
  });
});
