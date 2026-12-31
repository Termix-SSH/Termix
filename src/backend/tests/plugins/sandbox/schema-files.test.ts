/**
 * A plugin process loads core's table definitions for db.refs() under a list
 * of files it may read, and the desktop app unpacks the same files. A part of
 * the schema missing from either would break db.refs() only in a real build.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../../../..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const DB = "src/backend/database/db";

/** schema.js and every file it loads. */
function schemaFiles(): string[] {
  const found = new Set(["schema.js"]);
  for (const file of found) {
    const source = read(`${DB}/${file.replace(/\.js$/, ".ts")}`);
    for (const [, name] of source.matchAll(/from "\.\/([\w-]+\.js)"/g)) {
      found.add(name);
    }
  }
  return [...found].sort();
}

describe("the schema files a plugin process loads", () => {
  it("may all be read by the process, and nothing else in that folder", () => {
    const granted = [
      ...read("src/backend/plugins/sandbox/supervisor.ts").matchAll(
        /resolve\(here, "\.\.\/\.\.\/database\/db\/([^"]*)"/g,
      ),
    ].map(([, name]) => name);
    expect(granted.sort()).toEqual(schemaFiles());
  });

  it("are unpacked in the desktop app", () => {
    const { asarUnpack } = JSON.parse(read("electron-builder.json")) as {
      asarUnpack: string[];
    };
    const prefix = "dist/backend/backend/database/db/";
    const unpacked = asarUnpack
      .filter((entry) => entry.startsWith(prefix))
      .map((entry) => entry.slice(prefix.length));
    expect(unpacked.sort()).toEqual(schemaFiles());
  });
});
