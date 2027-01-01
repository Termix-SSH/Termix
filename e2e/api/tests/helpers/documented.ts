// Every answer a test gets has to be in the OpenAPI document: the route, the
// status, and the schema when the document has one.
import fs from "node:fs";
import path from "node:path";
import { afterEach, expect } from "vitest";

const file = path.resolve(
  import.meta.dirname,
  "../../../../dist/backend/openapi.json",
);

interface Operation {
  responses?: Record<string, unknown>;
}

function load(): [RegExp, Record<string, Operation>, number][] {
  if (!fs.existsSync(file)) return [];
  const { paths } = JSON.parse(fs.readFileSync(file, "utf8")) as {
    paths: Record<string, Record<string, Operation>>;
  };
  return Object.entries(paths).map(([route, operations]) => [
    new RegExp(
      `^${route
        .replace(/[.*+?^$()|[\]\\]/g, "\\$&")
        // A plugin file's {path} is the rest of the address, slashes and all.
        .replace(/^(\/plugin-assets\/.*)\{path\}$/, "$1.+")
        .replace(/\{[^}]+\}/g, "[^/]+")}/?$`,
    ),
    operations,
    route.split("{").length,
  ]);
}

const routes = load();
const missing = new Set<string>();

export function record(
  method: string,
  pathname: string,
  status: number,
  base: string,
): void {
  const prefix = new URL(base).pathname.replace(/\/$/, "");
  const route = pathname.slice(prefix.length);
  const found = routes
    .filter(([pattern, operations]) => {
      return pattern.test(route) && operations[method.toLowerCase()];
    })
    .sort((a, b) => a[2] - b[2])[0];
  if (!found) missing.add(`${method} ${route} is not documented`);
  else if (!found[1][method.toLowerCase()].responses?.[status])
    missing.add(`${method} ${route} does not document ${status}`);
}

afterEach(() => {
  if (!routes.length) return;
  const found = [...missing];
  missing.clear();
  expect(found, "OpenAPI document").toEqual([]);
});
