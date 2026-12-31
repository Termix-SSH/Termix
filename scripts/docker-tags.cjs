#!/usr/bin/env node
/**
 * Image tags for one build. Termix ships one image. Up to 26.12 there were
 * also -full and -minimal images, so those tags now point at the same image
 * and nobody has to edit a compose file.
 *
 *   node scripts/docker-tags.cjs --version 27.1.0 --build-type Production [--no-floating]
 *   node scripts/docker-tags.cjs --version 27.1.0 --build-type Beta --floating-only
 *   node scripts/docker-tags.cjs --version 26.12.3 --build-type Maintenance --floating-only
 *
 * Prints one tag per line.
 */

const OLD_SUFFIXES = ["", "-full", "-minimal"];

function withOldSuffixes(tag) {
  return OLD_SUFFIXES.map((suffix) => tag + suffix);
}

// "27.1.3" moves "27.1", so people can stay on one line and still get its
// patches. That is how 26.12 keeps getting fixes after 27.1.0 is out.
function lineTag(version) {
  const match = /^(\d+\.\d+)\.\d+$/.exec(String(version ?? ""));
  if (!match) throw new Error(`no release line in "${version}"`);
  return match[1];
}

/**
 * Tags that move on a release, all on the one image: latest and the line for
 * a stable, beta for a beta, only the line for a maintenance release of an
 * older line (latest stays on the newest version).
 */
function floatingTags(buildType, version) {
  if (buildType === "Beta") return withOldSuffixes("beta");
  if (buildType === "Production") {
    return [
      ...withOldSuffixes("latest"),
      ...(version ? withOldSuffixes(lineTag(version)) : []),
    ];
  }
  if (buildType === "Maintenance") return withOldSuffixes(lineTag(version));
  throw new Error(`${buildType} builds have no floating tag`);
}

function dockerTags({ version, buildType, floating = true }) {
  // A Docker tag, and never one that could clash with a floating tag.
  if (!/^[0-9][0-9A-Za-z._-]{0,100}$/.test(String(version))) {
    throw new Error(`bad version "${version}"`);
  }
  if (buildType === "Development") {
    return [`dev-${version}`, "dev-latest"];
  }
  if (buildType !== "Production" && buildType !== "Beta") {
    throw new Error(`unknown build type "${buildType}"`);
  }
  return [
    ...withOldSuffixes(version),
    ...(floating
      ? floatingTags(
          buildType,
          buildType === "Production" && !version.includes("-")
            ? version
            : undefined,
        )
      : []),
  ];
}

function parseArgs(argv) {
  const options = { floating: true, floatingOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--version") options.version = argv[++i];
    else if (arg === "--build-type") options.buildType = argv[++i];
    else if (arg === "--no-floating") options.floating = false;
    else if (arg === "--floating-only") options.floatingOnly = true;
    else throw new Error(`unknown argument ${arg}`);
  }
  return options;
}

if (require.main === module) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const tags = options.floatingOnly
      ? floatingTags(options.buildType, options.version)
      : dockerTags(options);
    process.stdout.write(tags.join("\n") + "\n");
  } catch (error) {
    console.error(error?.message ?? error);
    process.exit(1);
  }
}

module.exports = { dockerTags, floatingTags, lineTag, parseArgs };
