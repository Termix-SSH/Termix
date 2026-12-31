import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../../..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

/** First path segment of every router the main backend mounts. */
function mountedPrefixes(): string[] {
  const source = read("src/backend/database/database.ts");
  const found = new Set<string>();
  for (const match of source.matchAll(/app\.use\(\s*"\/([a-z0-9-]+)/g))
    found.add(match[1]);
  return [...found].sort();
}

describe.each(["docker/nginx.conf", "docker/nginx-https.conf"])(
  "%s",
  (file) => {
    const conf = read(file);
    it.each(mountedPrefixes())("sends /%s to the backend", (prefix) => {
      const location = new RegExp(`location[^{]*/${prefix}(?:[/( ]|\\{)`);
      expect(conf).toMatch(location);
    });

    it("keeps the live event stream open", () => {
      const block = /location = \/events \{([^}]*)\}/.exec(conf)?.[1] ?? "";
      expect(block).toContain("proxy_buffering off");
      expect(block).toContain("proxy_read_timeout 86400s");
    });
  },
);
