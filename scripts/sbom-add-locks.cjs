// Adds what lock files list and a CycloneDX SBOM is still missing: Rust crates
// from Cargo.lock, and every npm package from package-lock.json, since what the
// web UI and the desktop app are built from are development dependencies.
// Usage: sbom-add-locks.cjs <sbom.json> <Cargo.lock | package-lock.json>...
const fs = require("node:fs");
const path = require("node:path");

// Only crates fetched from a registry or git. Our own crates have no source.
function cargoCrates(text) {
  return text
    .split(/^\[\[package\]\]$/m)
    .slice(1)
    .map((block) => {
      const field = (key) =>
        new RegExp(`^${key} = "([^"]*)"`, "m").exec(block)?.[1];
      const name = field("name");
      const version = field("version");
      const checksum = field("checksum");
      return {
        name,
        version,
        source: field("source"),
        purl: `pkg:cargo/${name}@${version}`,
        hashes: checksum && [{ alg: "SHA-256", content: checksum }],
      };
    })
    .filter((crate) => crate.name && crate.version && crate.source);
}

function npmPackages(text) {
  return Object.entries(JSON.parse(text).packages ?? {})
    .filter(([key, pkg]) => key.includes("node_modules/") && !pkg.link)
    .map(([key, pkg]) => {
      const name = pkg.name ?? key.split("node_modules/").pop();
      const [alg, digest] = (pkg.integrity ?? "").split("-");
      return {
        name,
        version: pkg.version,
        purl: `pkg:npm/${name.replace("@", "%40")}@${pkg.version}`,
        hashes: digest && [
          {
            alg: alg.replace("sha", "SHA-"),
            content: Buffer.from(digest, "base64").toString("hex"),
          },
        ],
        development: Boolean(pkg.dev),
      };
    })
    .filter((pkg) => pkg.version);
}

function addLocks(sbom, locks) {
  const components = [...(sbom.components ?? [])];
  const key = (purl) => decodeURIComponent(purl ?? "").split("?")[0];
  const seen = new Set(components.map((component) => key(component.purl)));
  const found = locks
    .flatMap(({ file, text }) =>
      path.basename(file) === "Cargo.lock"
        ? cargoCrates(text)
        : npmPackages(text),
    )
    .sort((a, b) => (a.purl < b.purl ? -1 : a.purl > b.purl ? 1 : 0));
  for (const { name, version, purl, hashes, development } of found) {
    if (seen.has(key(purl))) continue;
    seen.add(key(purl));
    components.push({
      type: "library",
      "bom-ref": purl,
      name,
      version,
      purl,
      ...(hashes && { hashes }),
      ...(development && {
        properties: [{ name: "cdx:npm:package:development", value: "true" }],
      }),
    });
  }
  return { ...sbom, components };
}

module.exports = { cargoCrates, npmPackages, addLocks };

if (require.main === module) {
  const [sbomFile, ...files] = process.argv.slice(2);
  if (!sbomFile || !files.length) {
    console.error("Usage: sbom-add-locks.cjs <sbom.json> <lock file>...");
    process.exit(1);
  }
  const out = addLocks(
    JSON.parse(fs.readFileSync(sbomFile, "utf8")),
    files.map((file) => ({ file, text: fs.readFileSync(file, "utf8") })),
  );
  fs.writeFileSync(sbomFile, JSON.stringify(out, null, 2) + "\n");
}
