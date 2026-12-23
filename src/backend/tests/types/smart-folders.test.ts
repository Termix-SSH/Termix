import { describe, expect, it } from "vitest";
import {
  checkSmartRules,
  MAX_SMART_RULES,
  parseSmartRules,
} from "../../../types/smart-folders.js";

const tag = { field: "tag", values: ["prod"] };

describe("checkSmartRules", () => {
  it("trims and dedupes values", () => {
    expect(
      checkSmartRules({
        match: "all",
        rules: [
          { field: "tag", values: [" prod ", "prod", ""] },
          { field: "customField", name: " rack ", values: [] },
          { field: "lastUsed", days: 30, older: true },
        ],
      }),
    ).toEqual({
      match: "all",
      rules: [
        { field: "tag", values: ["prod"] },
        { field: "customField", name: "rack", values: [] },
        { field: "lastUsed", days: 30, older: true },
      ],
    });
  });

  it.each([
    ["no match mode", { rules: [tag] }],
    ["no rules", { match: "any", rules: [] }],
    ["an unknown field", { match: "any", rules: [{ field: "x" }] }],
    ["a rule with no value", { match: "any", rules: [{ ...tag, values: [] }] }],
    [
      "a number as a value",
      { match: "any", rules: [{ ...tag, values: [1] }] },
    ],
    [
      "no days",
      { match: "any", rules: [{ field: "lastUsed", days: 0, older: false }] },
    ],
    [
      "too many rules",
      { match: "any", rules: Array(MAX_SMART_RULES + 1).fill(tag) },
    ],
  ])("refuses %s", (_name, input) => {
    expect(checkSmartRules(input)).toBeNull();
  });
});

describe("parseSmartRules", () => {
  it("drops rules it cannot read and keeps the rest", () => {
    expect(
      parseSmartRules(
        JSON.stringify({ match: "any", rules: [{ field: "new" }, tag] }),
      ),
    ).toEqual({ match: "any", rules: [tag] });
  });

  it("leaves nothing to match when the value is broken", () => {
    expect(parseSmartRules("{")).toEqual({ match: "all", rules: [] });
    expect(parseSmartRules(null)).toEqual({ match: "all", rules: [] });
  });
});
