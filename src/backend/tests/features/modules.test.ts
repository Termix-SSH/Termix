import { expect, it } from "vitest";
import { BUILT_IN_FEATURES } from "../../features/list.js";
import { FEATURE_MODULES } from "../../features/modules.js";

it("has code for every built-in feature, and nothing else", () => {
  expect(Object.keys(FEATURE_MODULES).sort()).toEqual(
    BUILT_IN_FEATURES.map((feature) => feature.manifest.id).sort(),
  );
});
