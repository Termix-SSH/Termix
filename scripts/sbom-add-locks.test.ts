import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const { cargoCrates, npmPackages, addLocks } = createRequire(import.meta.url)(
  "./sbom-add-locks.cjs",
);

const cargo = `
version = 4

[[package]]
name = "serde"
version = "1.0.0"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "abc123"
dependencies = [
 "other",
]

[[package]]
name = "our-engine"
version = "0.1.0"
`;

const npm = JSON.stringify({
  packages: {
    "": { name: "app", version: "1.0.0" },
    "node_modules/react": { version: "19.0.0" },
    "node_modules/a/node_modules/@scope/b": {
      version: "2.0.0",
      dev: true,
      integrity: `sha512-${Buffer.from("hi").toString("base64")}`,
    },
    "node_modules/linked": { link: true },
  },
});

describe("sbom-add-locks", () => {
  it("reads fetched crates and skips our own", () => {
    expect(cargoCrates(cargo).map((c: { name: string }) => c.name)).toEqual([
      "serde",
    ]);
  });

  it("reads nested and scoped npm packages with their hashes", () => {
    const packages = npmPackages(npm);
    expect(packages.map((p: { purl: string }) => p.purl)).toEqual([
      "pkg:npm/react@19.0.0",
      "pkg:npm/%40scope/b@2.0.0",
    ]);
    expect(packages[1].hashes).toEqual([{ alg: "SHA-512", content: "6869" }]);
  });

  it("adds each package once and keeps what was there", () => {
    const react = { name: "react", purl: "pkg:npm/react@19.0.0" };
    const out = addLocks({ components: [react] }, [
      { file: "native/x/Cargo.lock", text: cargo },
      { file: "package-lock.json", text: npm },
      { file: "package-lock.json", text: npm },
    ]);
    expect(out.components.map((c: { purl: string }) => c.purl)).toEqual([
      "pkg:npm/react@19.0.0",
      "pkg:cargo/serde@1.0.0",
      "pkg:npm/%40scope/b@2.0.0",
    ]);
    expect(out.components[2].properties).toEqual([
      { name: "cdx:npm:package:development", value: "true" },
    ]);
  });
});
