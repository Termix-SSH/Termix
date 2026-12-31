import assert from "node:assert";
import zlib from "node:zlib";
import * as fc from "fast-check";
import {
  listArtifactMigrations,
  readArtifactManifest,
} from "../../plugins/artifact-manifest.js";
import { parseManifest, validateThemeCss } from "../../plugins/manifest.js";
import { manifest as alerts } from "../../features/alerts/manifest.js";
import { manifest as importExport } from "../../features/import-export/manifest.js";
import { fuzz, hostile } from "../fuzz/harness.js";
import { tarOf } from "../features/docker/tar-fixture.js";

/** A plugin from the Registry, with the parts built-in ones leave out. */
const community = {
  id: "sample",
  name: "Sample",
  version: "1.2.3",
  description: "A sample.",
  author: { name: "Someone", url: "https://example.com" },
  license: "MIT",
  docs: "https://example.com/docs",
  engine: { termix: ">=27.1.0", api: "^2.0.0" },
  entry: { backend: "backend.js", frontend: "frontend.js" },
  capabilities: ["ssh:exec", "network:outbound"],
  contributes: {
    permissions: [{ name: "use", label: "Use", description: "Use it." }],
    themes: [{ id: "nord", label: "Nord", file: "nord.css", base: "dark" }],
    settings: [
      { key: "name", type: "text", scope: "user", label: "Name", default: "" },
    ],
  },
  provides: [{ service: "sample.say", permission: "sample.use" }],
};

const manifests = [community, alerts, importExport].map((m) =>
  JSON.stringify(m),
);

// Archives. The changes are made to the plain tar, then it is packed, so they
// reach the tar reader and not only the gzip check.

const archive = (manifest: string) =>
  tarOf([
    { path: "manifest.json", body: manifest },
    { path: "backend.js", body: "export default {};" },
    {
      path: "migrations/sqlite/0001_start.sql",
      body: "CREATE TABLE p_sample_a (b text);",
    },
    { path: "frontend/", type: "Directory" },
  ]);

/** The errors the tar and gzip readers give for bytes that are neither. */
function refused(error: unknown): boolean {
  const code = (error as { code?: string }).code ?? "";
  return /^(Z_|TAR_|ERR_)/.test(code);
}

function read(packed: Buffer): void {
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = readArtifactManifest(packed);
  } catch (error) {
    assert.ok(error instanceof Error && !("code" in error), String(error));
  }
  if (parsed) parseManifest(parsed);
  try {
    listArtifactMigrations(packed, "sqlite");
  } catch (error) {
    if (!refused(error)) throw error;
  }
}

const tars = manifests.map(archive);

fuzz({
  name: "plugin-archive",
  input: hostile(tars, {
    words: [
      "manifest.json",
      "MANIFEST.JSON",
      "./",
      "../",
      "PaxHeader",
      "@LongLink",
      "ustar\0",
      " path=manifest.json\n",
      " size=99999999999\n",
    ],
  }),
  run: (input) => read(zlib.gzipSync(input, { level: 1 })),
});

fuzz({
  name: "plugin-archive-packed",
  input: hostile(tars.map((tar) => zlib.gzipSync(tar))),
  run: read,
});

// Manifests. Parts of a good one are swapped for other JSON.

interface Change {
  at: number;
  key: string;
  value: unknown;
}

/** Every object and list inside a value, itself included. */
function containers(value: unknown, found: object[] = []): object[] {
  if (value && typeof value === "object") {
    found.push(value);
    for (const child of Object.values(value)) containers(child, found);
  }
  return found;
}

const KEYS = [
  "__proto__",
  "constructor",
  "toString",
  "id",
  "name",
  "version",
  "engine",
  "api",
  "termix",
  "contributes",
  "permissions",
  "provides",
  "providesSecret",
  "actions",
  "settings",
  "themes",
  "type",
  "default",
  "options",
  "capabilities",
  "entry",
  "requires",
];

const change: fc.Arbitrary<Change> = fc.record({
  at: fc.nat(),
  key: fc.oneof(fc.constant(""), fc.constantFrom(...KEYS), fc.string()),
  value: fc.oneof(
    fc.jsonValue({ maxDepth: 3 }),
    fc.constantFrom(null, "", "a".repeat(5000), -1, 1e308, [], {}, [null]),
  ),
});

const manifestJson = fc
  .tuple(
    fc.constantFrom(...manifests),
    fc.array(change, { minLength: 1, maxLength: 6 }),
  )
  .map(([text, changes]) => {
    const root = JSON.parse(text) as object;
    for (const { at, key, value } of changes) {
      const all = containers(root);
      const target = all[at % all.length] as Record<string, unknown>;
      const keys = Object.keys(target);
      const name = key || keys[at % (keys.length || 1)] || "0";
      // An array's length is not a key.
      if (Array.isArray(target) && name === "length") continue;
      // Defined, so "__proto__" is a plain key as JSON.parse would make it.
      Object.defineProperty(target, name, {
        // A copy, as the constants are shared and would end up inside themselves.
        value: structuredClone(value),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return Buffer.from(JSON.stringify(root));
  });

fuzz({
  name: "plugin-manifest",
  input: fc.oneof(manifestJson, hostile(manifests)),
  run: (input) => {
    let raw: unknown;
    try {
      raw = JSON.parse(input.toString("utf8"));
    } catch {
      return;
    }
    const { manifest, errors } = parseManifest(raw);
    assert.ok(manifest || errors.length > 0);
  },
});

fuzz({
  name: "plugin-theme-css",
  input: hostile(
    [
      `.nord { --background: #2e3440; background: url("assets/a.png") }
@media (min-width: 1px) { html.nord .a[b="c,d"] { color: red } }
/* note */ :root.nord::after { content: "}" }`,
    ],
    {
      words: [
        "url(",
        "image-set(",
        "@import ",
        "@media ",
        "expression(",
        "/*",
        "*/",
        "\\",
        "\\75 ",
        '"',
        "'",
        "{",
        "}",
        "(",
        ")",
        ",",
        ";",
        "data:image/png,",
        "//",
      ],
    },
  ),
  run: (input) => {
    validateThemeCss(input.toString("utf8"), "nord");
  },
});
