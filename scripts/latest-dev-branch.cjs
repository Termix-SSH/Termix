const { parseDevBranch } = require("./parse-dev-branch.cjs");

function compareSemver(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

// "26.12.3" belongs to line "26.12". Lines older than the newest stable
// release only get maintenance patches, never betas.
function lineOlderThan(version, stable) {
  const [a, b] = version.split(".").map(Number);
  const [c, d] = stable.replace(/^v/, "").split(".").map(Number);
  return a < c || (a === c && b < d);
}

/**
 * The newest dev-X.Y.Z branch. With `stable` (the newest stable version),
 * branches of older lines (dev-26.12.N after 27.1.0) and versions that are
 * already out are skipped.
 */
function latestDevBranch(refs, { stable } = {}) {
  const versions = [];
  for (const ref of refs) {
    const name = ref.replace(/^refs\/heads\//, "").trim();
    if (!name) continue;
    let version;
    try {
      version = parseDevBranch(name);
    } catch {
      continue; // not a dev-X.Y.Z branch
    }
    if (stable && /^v?\d+\.\d+\.\d+$/.test(stable)) {
      const plain = stable.replace(/^v/, "");
      if (lineOlderThan(version, plain)) continue;
      if (compareSemver(version, plain) <= 0) continue;
    }
    versions.push({ name, version });
  }

  if (versions.length === 0) {
    throw new Error("no dev-X.Y.Z branches found");
  }

  versions.sort((a, b) => compareSemver(a.version, b.version));
  return versions[versions.length - 1].name;
}

module.exports = { latestDevBranch, lineOlderThan, compareSemver };

if (require.main === module) {
  const input = require("fs").readFileSync(0, "utf8");
  const refs = input.split("\n").filter(Boolean);
  const flag = process.argv.indexOf("--stable");
  const stable = flag !== -1 ? process.argv[flag + 1] : undefined;
  try {
    process.stdout.write(latestDevBranch(refs, { stable }) + "\n");
  } catch (err) {
    console.error(`latest-dev-branch: ${err.message}`);
    process.exit(1);
  }
}
