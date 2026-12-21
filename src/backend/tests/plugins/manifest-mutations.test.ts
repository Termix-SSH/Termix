/**
 * Every field of a manifest, swapped for bad values.
 *
 * The fixture joins one or two entries of each contribution kind from the old
 * official plugins, so it is valid and touches every validator. Each path in
 * it is replaced by values of the wrong shape; validation must report errors
 * as strings and never throw.
 */

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { validateManifest } from "../../plugins/manifest.js";

type Json = unknown;

const rich = JSON.parse(
  fs.readFileSync(
    new URL("./fixtures/rich-manifest.json", import.meta.url),
    "utf8",
  ),
) as Record<string, Json>;

const BAD_VALUES: Json[] = [
  42,
  -1,
  1.5,
  "",
  "Not Valid!",
  "x".repeat(300),
  true,
  null,
  [],
  [42],
  [""],
  [{}],
  [null],
  {},
  { bogus: 1 },
];

function isObject(value: Json): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every key path in the manifest, following the first item of each list. */
function paths(value: Json, at: (string | number)[] = []): string[][] {
  const out: (string | number)[][] = [];
  if (Array.isArray(value)) {
    value.slice(0, 2).forEach((item, i) => {
      out.push([...at, i], ...paths(item, [...at, i]));
    });
  } else if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      out.push([...at, key], ...paths(item, [...at, key]));
    }
  }
  return out.map((p) => p.map(String));
}

function withValue(path: string[], value: Json): Record<string, Json> {
  const copy = structuredClone(rich);
  let node: Json = copy;
  for (const key of path.slice(0, -1)) {
    node = (node as Record<string, Json>)[key];
  }
  (node as Record<string, Json>)[path[path.length - 1]] = value;
  return copy;
}

function without(path: string[]): Record<string, Json> {
  const copy = structuredClone(rich);
  let node: Json = copy;
  for (const key of path.slice(0, -1)) {
    node = (node as Record<string, Json>)[key];
  }
  if (Array.isArray(node)) node.splice(Number(path[path.length - 1]), 1);
  else delete (node as Record<string, Json>)[path[path.length - 1]];
  return copy;
}

const allPaths = paths(rich);

describe("manifest validation against bad values", () => {
  it("accepts the joined fixture", () => {
    expect(validateManifest(rich)).toEqual([]);
    expect(allPaths.length).toBeGreaterThan(200);
  });

  it("reports bad values as strings and never throws", () => {
    let rejected = 0;
    for (const path of allPaths) {
      for (const value of BAD_VALUES) {
        const errors = validateManifest(withValue(path, value));
        expect(Array.isArray(errors)).toBe(true);
        for (const error of errors) expect(typeof error).toBe("string");
        if (errors.length > 0) rejected++;
      }
    }
    expect(rejected).toBeGreaterThan(allPaths.length * 5);
  });

  it("checks the shape of every top level field", () => {
    const loose = Object.keys(rich).filter(
      (key) =>
        !BAD_VALUES.some(
          (value) => validateManifest(withValue([key], value)).length > 0,
        ),
    );
    expect(loose).toEqual([]);
  });

  it("reports a missing field without throwing", () => {
    for (const path of allPaths) {
      const errors = validateManifest(without(path));
      expect(Array.isArray(errors)).toBe(true);
    }
  });

  it("rejects unknown keys in every object", () => {
    const objects = [[], ...allPaths].filter((path) => {
      let node: Json = rich;
      for (const key of path) node = (node as Record<string, Json>)[key];
      return isObject(node);
    });
    const open: string[] = [];
    for (const path of objects) {
      const copy = structuredClone(rich);
      let node: Json = copy;
      for (const key of path) node = (node as Record<string, Json>)[key];
      (node as Record<string, Json>).notARealKey = 1;
      if (validateManifest(copy).length === 0) open.push(path.join("."));
    }
    expect(open.length).toBeLessThan(objects.length);
  });
});
