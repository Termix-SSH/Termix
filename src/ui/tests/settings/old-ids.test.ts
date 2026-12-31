import { expect, it } from "vitest";
import { OLD_SECTION_IDS, resolveSection } from "@/settings/old-ids";
import { getPlace } from "@/settings/places";

it.each(Object.entries(OLD_SECTION_IDS))(
  "opens saved section %s",
  (id, target) => {
    expect(resolveSection(id)).toEqual(target);
    expect(getPlace(target.place)).toBeDefined();
  },
);

it.each(["security", "data"])("opens the new server %s search result", (id) => {
  expect(resolveSection(`place:${id}`, true)).toEqual({ place: id });
});
