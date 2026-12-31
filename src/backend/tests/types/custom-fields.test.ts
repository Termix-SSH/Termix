import { describe, expect, it } from "vitest";
import {
  checkCustomFields,
  customFieldLink,
  customFieldValue,
  MAX_CUSTOM_FIELDS,
  MAX_FIELD_NAME,
  MAX_FIELD_VALUE,
  parseCustomFields,
  storedCustomFields,
} from "../../../types/custom-fields.js";

describe("checkCustomFields", () => {
  it("trims names and values", () => {
    expect(checkCustomFields([{ name: " rack ", value: " A1 " }])).toEqual({
      fields: [{ name: "rack", value: "A1" }],
    });
    expect(checkCustomFields(null)).toEqual({ fields: [] });
  });

  it.each([
    ["not a list", "x", "list"],
    ["not a pair", [1], "list"],
    ["an empty name", [{ name: " ", value: "a" }], "name"],
    ["braces in a name", [{ name: "a}}", value: "a" }], "name"],
    [
      "a long name",
      [{ name: "a".repeat(MAX_FIELD_NAME + 1), value: "" }],
      "name",
    ],
    [
      "a long value",
      [{ name: "a", value: "b".repeat(MAX_FIELD_VALUE + 1) }],
      "value",
    ],
    ["a new line", [{ name: "a", value: "b\nrm" }], "value"],
    ["an escape code", [{ name: "a", value: "b\u001b[A" }], "value"],
    [
      "one name twice",
      [
        { name: "a", value: "" },
        { name: "A", value: "" },
      ],
      "duplicate",
    ],
    [
      "too many",
      Array.from({ length: MAX_CUSTOM_FIELDS + 1 }, (_, i) => ({
        name: `f${i}`,
        value: "",
      })),
      "count",
    ],
  ])("refuses %s", (_name, input, problem) => {
    expect(checkCustomFields(input)).toEqual({ problem });
  });
});

describe("parseCustomFields", () => {
  it("drops what breaks the rules and keeps the rest", () => {
    expect(
      parseCustomFields(
        JSON.stringify([
          { name: "ok", value: "1" },
          { name: "bad", value: "a\rb" },
          { name: "OK", value: "2" },
          null,
        ]),
      ),
    ).toEqual([{ name: "ok", value: "1" }]);
    expect(parseCustomFields("not json")).toEqual([]);
    expect(parseCustomFields({})).toEqual([]);
  });

  it("stops at the cap", () => {
    const many = Array.from({ length: 100 }, (_, i) => ({
      name: `f${i}`,
      value: "",
    }));
    expect(parseCustomFields(many)).toHaveLength(MAX_CUSTOM_FIELDS);
  });

  it("stores null for no fields", () => {
    expect(storedCustomFields([])).toBeNull();
    expect(storedCustomFields([{ name: "a", value: "b" }])).toBe(
      '[{"name":"a","value":"b"}]',
    );
    expect(customFieldValue([{ name: "Rack", value: "A" }], "rack")).toBe("A");
  });
});

describe("customFieldLink", () => {
  it("allows only http and https", () => {
    expect(customFieldLink("https://t.example/1")).toBe("https://t.example/1");
    expect(customFieldLink("HTTP://t.example")).toBe("http://t.example/");
    for (const value of [
      "javascript:alert(1)",
      "data:text/html,x",
      "file:///etc/passwd",
      "ftp://x",
      "https://a b",
      "https://",
      "//evil",
      "rack 1",
    ]) {
      expect(customFieldLink(value)).toBeNull();
    }
  });
});
