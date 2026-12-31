import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/locales/en.json";

const FILE = path.resolve(
  import.meta.dirname,
  "../../../shell/frame/SidebarFooter.tsx",
);

function lookup(key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      en,
    );
}

describe("sidebar footer text", () => {
  it("has English text for every key it shows", () => {
    const source = fs.readFileSync(FILE, "utf8");
    const keys = [...source.matchAll(/\bt\("([\w.-]+)"/g)].map((m) => m[1]);
    expect(keys).toContain("common.logout");
    expect(keys.filter((key) => typeof lookup(key) !== "string")).toEqual([]);
  });
});
