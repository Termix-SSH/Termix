import { expect, it } from "vitest";
import i18n from "@/i18n/i18n";
import { labelKeyOf, PLACES } from "@/settings/places";

it("has a name for every settings row the search can show", async () => {
  await i18n.changeLanguage("en");
  await import("@/i18n/parts/settings-labels");
  const missing = PLACES.flatMap((place) => place.entries)
    .map(labelKeyOf)
    .filter((key) => !key.startsWith("features.") && !i18n.exists(key));
  expect(missing).toEqual([]);
});
