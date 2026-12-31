import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { openImportFile } from "../../database/import-file.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-import-file-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

it.each([
  ["an empty file", ""],
  ["a text file", "name,ip,port\nweb,10.0.0.1,22\n"],
])("refuses %s, which is not a database", (name, content) => {
  const file = path.join(dir, `${name}.sqlite`);
  fs.writeFileSync(file, content);
  expect(() => openImportFile(file)).toThrow("not a SQLite database");
});
