import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import en from "@/locales/en.json";
import { labelKeyOf, PLACES } from "@/settings/places";
import { unusedKeys, type Source } from "./unused-keys";

const root = path.resolve(__dirname, "../../../..");

function sources(dir: string): Source[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory())
      return ["node_modules", "dist", "tests", "locales"].includes(entry.name)
        ? []
        : sources(full);
    return /\.(tsx?|[cm]?js|json|html)$/.test(entry.name)
      ? [{ file: full, text: fs.readFileSync(full, "utf8") }]
      : [];
  });
}

// The settings search builds these from the list of places.
const settings: Source = {
  file: "src/ui/settings/places.ts",
  text: PLACES.flatMap((place) => [
    `settings.place.${place.id}`,
    ...place.entries.flatMap((entry) => [
      labelKeyOf(entry),
      entry.hintKey ?? `settings.${entry.id}Hint`,
      `settings.keywords.${entry.id.replaceAll(":", ".")}`,
    ]),
  ])
    .map((key) => JSON.stringify(key))
    .join("\n"),
};

function keys(node: object, at = ""): string[] {
  return Object.entries(node).flatMap(([name, value]) =>
    value && typeof value === "object"
      ? keys(value, `${at}${name}.`)
      : [`${at}${name}`],
  );
}

describe("unused translation keys", () => {
  it("finds a key nothing asks for, however the others are built", () => {
    const code = [
      {
        file: "src/ui/features/demo/Panel.tsx",
        text: [
          't("panel.title"); t(`panel.state.row.${state}`);',
          "t(`panel.${verb}ToHost`); t(`panel.${kind}`); const k = 'copy';",
        ].join("\n"),
      },
    ];
    const asked = [
      "features.demo.panel.title",
      "features.demo.panel.state.row.done_one",
      "features.demo.panel.copyToHost",
      "features.demo.panel.copy",
    ];
    expect(
      unusedKeys([...asked, "features.demo.panel.gone", "panel.title2"], code),
    ).toEqual(["features.demo.panel.gone", "panel.title2"]);
  });

  it("en.json has no key that nothing uses", () => {
    const code = [
      "src",
      "packages/plugin-sdk/src",
      "packages/plugin-kit/src",
      "electron",
    ].flatMap((dir) => sources(path.join(root, dir)));
    expect(unusedKeys(keys(en), [...code, settings])).toEqual([]);
  });
});
