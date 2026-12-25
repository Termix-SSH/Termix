#!/usr/bin/env node
// The steps of .github/workflows/image-rebuild.yml: a released image built
// again from its own tag, with newer base images and Debian packages. It never
// changes Termix's code or version, and it only ever writes Docker images.
//
//   node scripts/image-rebuild.mjs <targets|current|decide|prepare|apply|build|compare|verify|tags>

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const require = createRequire(import.meta.url);
const { lineTag } = require("./docker-tags.cjs");
const { compareSemver } = require("./latest-dev-branch.cjs");
const { syncVersion } = require("./sync-version.cjs");

export const PRIMARY = "ghcr.io/termix-ssh/termix";
// Older lines that still get security fixes after a newer line is out.
export const MAINTAINED = [{ line: "26.12", after: "27.1", months: 3 }];
const LABEL = "site.termix.image";
const UPDATE =
  "apt-get -o Acquire::Check-Valid-Until=false -o Acquire::Retries=5 update && ";
const UPGRADE =
  "DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=5 upgrade -y --no-install-recommends && ";

const lineOf = (version) => version.split(".").slice(0, 2).join(".");
const versionOf = (tag) => tag.replace(/^v/, "");
const plain = /^\d+\.\d+\.\d+$/;

function newest(versions) {
  return [...versions].sort(compareSemver).at(-1);
}

/**
 * The released versions whose images are kept up to date. A test run also
 * takes the newest beta, so the next line's image is proven before it is out.
 */
export function targetVersions(releases, now, { test = false } = {}) {
  const stables = releases.filter(
    (r) => !r.isPrerelease && !r.isDraft && plain.test(versionOf(r.tagName)),
  );
  const versions = stables.map((r) => versionOf(r.tagName));
  const latest = newest(versions);
  if (!latest) return [];
  const out = [latest];

  for (const { line, after, months } of MAINTAINED) {
    const starts = stables
      .filter((r) => lineOf(versionOf(r.tagName)) === after)
      .map((r) => Date.parse(r.publishedAt));
    if (!starts.length) continue;
    const end = new Date(Math.min(...starts));
    end.setUTCMonth(end.getUTCMonth() + months);
    const kept = newest(versions.filter((v) => lineOf(v) === line));
    if (now < end && kept && !out.includes(kept)) out.push(kept);
  }

  if (test) {
    const betas = releases
      .filter((r) => r.isPrerelease && !r.isDraft)
      .map((r) => versionOf(r.tagName))
      .filter((v) => /-beta\.\d+$/.test(v))
      .filter((v) => compareSemver(v.split("-")[0], latest) > 0);
    const beta = [...betas].sort((a, b) => {
      const [av, an] = a.split("-beta.");
      const [bv, bn] = b.split("-beta.");
      return compareSemver(av, bv) || Number(an) - Number(bn);
    });
    if (beta.length) out.push(beta.at(-1));
  }
  return out;
}

/** Fixable Debian findings in a grype report, one per package and advisory. */
export function fixablePackages(report) {
  const found = new Set();
  for (const match of report.matches ?? []) {
    if (match.artifact?.type !== "deb") continue;
    if (match.vulnerability?.fix?.state !== "fixed") continue;
    found.add(`${match.artifact.name} ${match.vulnerability.id}`);
  }
  return [...found].sort();
}

/** Security releases of the same Node major that came after this version. */
export function nodeSecurityReleases(index, current) {
  const have = versionOf(current);
  const major = have.split(".")[0];
  return index
    .filter((r) => r.security)
    .map((r) => versionOf(r.version))
    .filter((v) => v.split(".")[0] === major && compareSemver(v, have) > 0)
    .sort(compareSemver);
}

/** Whether the rebuilt image is better than the published one. */
export function improved(before, after) {
  return (
    after.packages.length < before.packages.length ||
    after.node.length < before.node.length
  );
}

export function baseImages(dockerfile) {
  const found = new Set();
  for (const match of dockerfile.matchAll(
    /^FROM (?:--platform=\S+ )?([^\s@]+)@sha256:[0-9a-f]{64}/gm,
  )) {
    found.add(match[1]);
  }
  return [...found];
}

/**
 * The tag's Dockerfile with newer base digests, and the packages the base
 * already has upgraded in the last stage (the one that ships).
 */
export function rebuildDockerfile(dockerfile, bases) {
  let text = dockerfile.replace(
    /^(FROM (?:--platform=\S+ )?)([^\s@]+)@sha256:[0-9a-f]{64}/gm,
    (_, from, image) => {
      if (!/^sha256:[0-9a-f]{64}$/.test(bases[image] ?? "")) {
        throw new Error(`no new digest for ${image}`);
      }
      return `${from}${image}@${bases[image]}`;
    },
  );
  const stage = text.lastIndexOf("\nFROM ");
  const update = text.indexOf(UPDATE, stage);
  if (stage < 0 || update < 0) {
    throw new Error("the last stage has no apt-get update to upgrade after");
  }
  const at = update + UPDATE.length;
  return text.slice(0, at) + UPGRADE + text.slice(at);
}

/** 26.12 has an image per plugin profile, 27.1 one image under three names. */
export function variantsOf(dockerfile) {
  if (/^ARG PLUGIN_PROFILE/m.test(dockerfile)) {
    return [
      { profile: "standard", suffixes: [""] },
      { profile: "full", suffixes: ["-full"] },
      { profile: "minimal", suffixes: ["-minimal"] },
    ];
  }
  return [{ profile: "", suffixes: ["", "-full", "-minimal"] }];
}

/**
 * The tags to move in one repository, in order. `digest` answers what a tag
 * points at now, or null. A floating tag moves only when it points at the
 * image being replaced, so latest never goes back to an older line. The
 * version tag moves last, so a run that stops halfway is picked up again.
 */
export function tagMoves({ version, rebuild, suffixes }, digest) {
  const moves = [];
  let first = true;
  for (const suffix of suffixes) {
    const tag = `${version}${suffix}`;
    const old = digest(tag);
    if (!old) continue;
    if (first) {
      moves.push({ tag: `${version}-r${rebuild}${suffix}`, to: "new" });
      // The image the release published stays reachable by name.
      if (!digest(`${version}-r1${suffix}`)) {
        moves.push({ tag: `${version}-r1${suffix}`, to: old });
      }
      first = false;
    }
    if (!version.includes("-")) {
      const latest = `latest${suffix}`;
      if (digest(latest) === old) moves.push({ tag: latest, to: "new" });
      const line = `${lineTag(version)}${suffix}`;
      const now = digest(line);
      if (now === old || !now) moves.push({ tag: line, to: "new" });
    }
    moves.push({ tag, to: "new" });
  }
  return moves;
}

const run = (command, args, options = {}) =>
  execFileSync(command, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  }).trim();
const docker = (...args) => run("docker", args);
const show = (args) => {
  const result = spawnSync("docker", args, { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`docker ${args[0]} failed`);
};

function output(name, value) {
  console.log(`${name}=${value}`);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  }
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) =>
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");

/** What a tag points at, or null when the repository has no such tag. */
function digestOf(ref) {
  const result = spawnSync(
    "docker",
    ["buildx", "imagetools", "inspect", ref, "--format", "{{json .Manifest}}"],
    { encoding: "utf8" },
  );
  if (result.status === 0) return JSON.parse(result.stdout).digest;
  if (/not found|manifest unknown/i.test(result.stderr)) return null;
  throw new Error(`could not read ${ref}: ${result.stderr.trim()}`);
}

function imageConfig(ref) {
  const all = JSON.parse(
    docker(
      "buildx",
      "imagetools",
      "inspect",
      ref,
      "--format",
      "{{json .Image}}",
    ),
  );
  return all["linux/amd64"] ?? all;
}

// The files in an image, in MiB.
const sizeOf = (image) =>
  Number(
    docker(
      "run",
      "--rm",
      "--network",
      "none",
      "--entrypoint",
      "du",
      image,
      "-sxm",
      "/",
    ).split(/\s/)[0],
  );

const nodeVersion = (image) =>
  docker(
    "run",
    "--rm",
    "--network",
    "none",
    "--entrypoint",
    "/usr/local/bin/node",
    image,
    "--version",
  );
const appVersion = (image) =>
  JSON.parse(
    docker(
      "run",
      "--rm",
      "--network",
      "none",
      "--entrypoint",
      "cat",
      image,
      "/app/package.json",
    ),
  ).version;

async function findings(reportFile, image) {
  const response = await fetch("https://nodejs.org/dist/index.json");
  if (!response.ok) throw new Error(`nodejs.org answered ${response.status}`);
  return {
    packages: fixablePackages(readJson(reportFile)),
    node: nodeSecurityReleases(await response.json(), nodeVersion(image)),
  };
}

function summary(title, found) {
  const lines = [
    `### ${title}`,
    `- Debian packages with a fix out: ${found.packages.length}`,
    ...found.packages.slice(0, 40).map((entry) => `  - ${entry}`),
    `- Node security releases missing: ${found.node.join(", ") || "none"}`,
  ].join("\n");
  console.log(lines);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines + "\n");
  }
}

function labelsFor(plan) {
  const repository = process.env.GITHUB_REPOSITORY ?? "Termix-SSH/Termix";
  return {
    "org.opencontainers.image.source": `https://github.com/${repository}`,
    "org.opencontainers.image.revision": plan.revision,
    "org.opencontainers.image.version": plan.version,
    "org.opencontainers.image.created": new Date(plan.epoch * 1000)
      .toISOString()
      .replace(".000Z", "Z"),
    [`${LABEL}.rebuild`]: String(plan.rebuild),
    [`${LABEL}.snapshot`]: String(plan.epoch),
    [`${LABEL}.bases`]: Object.entries(plan.bases)
      .map(([image, digest]) => `${image}@${digest}`)
      .join(","),
  };
}

export function buildArgs(plan, variant, source) {
  const args = [
    "buildx",
    "build",
    "-f",
    path.join(source, "docker/Dockerfile"),
    "--build-arg",
    "BUILDKIT_CONTEXT_KEEP_GIT_DIR=1",
    "--build-arg",
    `SOURCE_DATE_EPOCH=${plan.epoch}`,
  ];
  if (variant.profile) {
    args.push("--build-arg", `PLUGIN_PROFILE=${variant.profile}`);
  }
  for (const [name, value] of Object.entries(labelsFor(plan))) {
    args.push("--label", `${name}=${value}`);
  }
  return args;
}

/** The bases and snapshot a rebuilt image says it was made from. */
export function planFromLabels(labels) {
  const bases = {};
  for (const entry of String(labels[`${LABEL}.bases`] ?? "").split(",")) {
    const [image, digest] = entry.split("@");
    if (digest) bases[image] = digest;
  }
  const epoch = Number(labels[`${LABEL}.snapshot`]);
  if (!epoch || !Object.keys(bases).length) {
    throw new Error("this image has no rebuild labels");
  }
  return {
    bases,
    epoch,
    rebuild: Number(labels[`${LABEL}.rebuild`]),
    revision: labels["org.opencontainers.image.revision"],
    version: labels["org.opencontainers.image.version"],
  };
}

async function request(base, method, route, { cookie, body } = {}) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: base,
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${route} answered ${response.status}`);
  }
  return { response, text };
}

async function login(base, user) {
  const { response } = await request(base, "POST", "/users/login", {
    body: user,
  });
  return response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

async function healthy(name) {
  const end = Date.now() + 300_000;
  while (Date.now() < end) {
    const [running, health] = docker(
      "inspect",
      "-f",
      "{{.State.Running}} {{.State.Health.Status}}",
      name,
    ).split(" ");
    if (health === "healthy") return;
    if (running !== "true") break;
    await sleep(3000);
  }
  spawnSync("docker", ["logs", "--tail", "200", name], { stdio: "inherit" });
  throw new Error(`${name} did not become healthy`);
}

/**
 * The image smoke and the upgrade check: the published image makes a user and
 * a host, then the rebuilt one takes over the same data.
 */
async function verify(oldImage, newImage) {
  const name = "termix-rebuild-check";
  const port = 18080;
  const base = `http://127.0.0.1:${port}`;
  const user = { username: "rebuild", password: "Rebuild-check-9431" };
  const start = (image) =>
    docker(
      "run",
      "-d",
      "--name",
      name,
      "-p",
      `127.0.0.1:${port}:8080`,
      "-v",
      `${name}:/app/data`,
      "-e",
      "ENABLE_TELEMETRY=false",
      image,
    );
  const remove = () => spawnSync("docker", ["rm", "-f", name]);
  const clean = () => {
    remove();
    spawnSync("docker", ["volume", "rm", "-f", name]);
  };

  const [was, is] = [sizeOf(oldImage), sizeOf(newImage)];
  console.log(`image files: ${was} MiB before, ${is} MiB now`);
  if (is > was * 1.1) throw new Error("the image grew by more than a tenth");

  clean();
  try {
    start(oldImage);
    await healthy(name);
    await request(base, "POST", "/users/create", { body: user });
    await request(base, "POST", "/host/db/host", {
      cookie: await login(base, user),
      body: {
        name: "kept-host",
        ip: "192.0.2.10",
        port: 22,
        username: "bench",
        authType: "password",
        password: "fixture-pass",
        enableTerminal: true,
      },
    });
    docker("stop", name);
    remove();

    start(newImage);
    await healthy(name);
    const page = await request(base, "GET", "/");
    if (!page.text.includes('<div id="root"')) {
      throw new Error("the web page is not the app");
    }
    const { text } = await request(base, "GET", "/host/db/host", {
      cookie: await login(base, user),
    });
    if (!text.includes("kept-host")) {
      throw new Error("the saved host is gone after the update");
    }
    console.log("smoke and upgrade check passed");
  } finally {
    clean();
  }
}

/** Edits the checked out source the way the build needs it. */
function editSource(source, plan) {
  const file = path.join(source, "docker/Dockerfile");
  fs.writeFileSync(
    file,
    rebuildDockerfile(fs.readFileSync(file, "utf8"), plan.bases),
  );
  // A beta gets its version at build time, as docker.yml does it.
  if (plan.version.includes("-beta.")) {
    syncVersion(plan.version, { root: source });
  }
}

const commands = {
  targets() {
    const releases = JSON.parse(
      run("gh", [
        "release",
        "list",
        "--limit",
        "100",
        "--json",
        "tagName,isPrerelease,isDraft,publishedAt",
      ]),
    );
    const test = process.env.DRY_RUN !== "false";
    let versions = targetVersions(releases, new Date(), { test });
    const wanted = process.env.VERSION_INPUT;
    if (wanted) {
      // A real run only takes versions that are still maintained.
      const known = releases.some((r) => versionOf(r.tagName) === wanted);
      if (test ? !known : !versions.includes(wanted)) {
        throw new Error(`${wanted} is not a version that gets rebuilds`);
      }
      versions = [wanted];
    }
    output("versions", JSON.stringify(versions));
  },

  current(version) {
    const digest = digestOf(`${PRIMARY}:${version}`);
    if (!digest) throw new Error(`${PRIMARY}:${version} does not exist`);
    const labels = imageConfig(`${PRIMARY}:${version}`).config.Labels ?? {};
    output("image", `${PRIMARY}@${digest}`);
    output("rebuild", Number(labels[`${LABEL}.rebuild`] ?? 1) + 1);
  },

  async decide(report, image, planFile) {
    const before = await findings(report, image);
    summary("Published image", before);
    writeJson(planFile, { before });
    output("needed", before.packages.length + before.node.length > 0);
  },

  prepare(source, planFile, version, rebuild) {
    const file = path.join(source, "docker/Dockerfile");
    const dockerfile = fs.readFileSync(file, "utf8");
    const bases = {};
    for (const image of baseImages(dockerfile)) {
      bases[image] = digestOf(image);
    }
    const plan = {
      ...(fs.existsSync(planFile) ? readJson(planFile) : {}),
      version,
      rebuild: Number(rebuild),
      revision: run("git", ["-C", source, "rev-parse", "HEAD"]),
      // An hour back, so the Debian snapshot service already has it.
      epoch: Math.floor(Date.now() / 1000) - 3600,
      bases,
      variants: variantsOf(dockerfile),
    };
    writeJson(planFile, plan);
    editSource(source, plan);
  },

  apply(source, planFile) {
    editSource(source, readJson(planFile));
  },

  /** amd64 images in the local Docker, the ones the checks run. */
  build(source, planFile) {
    const plan = readJson(planFile);
    for (const variant of plan.variants) {
      const tag = `termix-rebuild${variant.profile ? `:${variant.profile}` : ""}`;
      show([
        ...buildArgs(plan, variant, source),
        "--platform",
        "linux/amd64",
        "--provenance=false",
        "--sbom=false",
        "--output",
        `type=docker,name=${tag},rewrite-timestamp=true`,
        source,
      ]);
      variant.local = tag;
      variant.layers = JSON.parse(
        docker("image", "inspect", "-f", "{{json .RootFS.Layers}}", tag),
      );
    }
    writeJson(planFile, plan);
    output("image", plan.variants[0].local);
  },

  /** The arm64 half a publish would build, to see that it builds. */
  "build-arm"(source, planFile) {
    const plan = readJson(planFile);
    for (const variant of plan.variants) {
      show([
        ...buildArgs(plan, variant, source),
        "--platform",
        "linux/arm64",
        "--provenance=false",
        "--sbom=false",
        "--output",
        "type=cacheonly",
        source,
      ]);
    }
  },

  async compare(report, oldImage, planFile) {
    const plan = readJson(planFile);
    const image = plan.variants[0].local;
    const after = await findings(report, image);
    summary("Rebuilt image", after);
    const was = appVersion(oldImage);
    const is = appVersion(image);
    if (was !== is) throw new Error(`the version changed from ${was} to ${is}`);
    plan.after = after;
    writeJson(planFile, plan);
    output("improved", improved(plan.before, after));
  },

  /** Each built image against the published one of the same profile. */
  async verify(planFile) {
    const { version, variants } = readJson(planFile);
    for (const variant of variants) {
      const published = `${PRIMARY}:${version}${variant.suffixes[0]}`;
      docker("pull", "-q", published);
      await verify(published, variant.local);
    }
  },

  /** Pushes one variant for both chips and checks it is what was tested. */
  push(source, planFile, index) {
    const plan = readJson(planFile);
    const variant = plan.variants[Number(index)];
    const tag = `${PRIMARY}:${plan.version}-r${plan.rebuild}${variant.suffixes[0]}`;
    const metadata = `${planFile}.metadata.json`;
    show([
      ...buildArgs(plan, variant, source),
      "--platform",
      "linux/amd64,linux/arm64",
      "--provenance=mode=max",
      "--sbom=true",
      "--metadata-file",
      metadata,
      "--output",
      `type=registry,name=${tag},compression=zstd,rewrite-timestamp=true`,
      source,
    ]);
    const digest = readJson(metadata)["containerimage.digest"];
    const layers = imageConfig(`${PRIMARY}@${digest}`).rootfs.diff_ids;
    if (JSON.stringify(layers) !== JSON.stringify(variant.layers)) {
      throw new Error("the pushed image is not the one that was tested");
    }
    variant.digest = digest;
    writeJson(planFile, plan);
  },

  /** Puts the pushed images and their tags into one repository, signed. */
  tags(planFile, repo) {
    const plan = readJson(planFile);
    for (const variant of plan.variants) {
      if (!variant.digest) throw new Error("a variant was never pushed");
      const moves = tagMoves({ ...plan, suffixes: variant.suffixes }, (tag) =>
        digestOf(`${repo}:${tag}`),
      );
      if (!moves.length) {
        console.log(`${repo} has no ${plan.version}, left alone`);
        continue;
      }
      for (const { tag, to } of moves) {
        const from =
          to === "new" ? `${PRIMARY}@${variant.digest}` : `${repo}@${to}`;
        show([
          "buildx",
          "imagetools",
          "create",
          "--tag",
          `${repo}:${tag}`,
          from,
        ]);
      }
      run("cosign", ["sign", "--yes", `${repo}@${variant.digest}`], {
        stdio: "inherit",
      });
    }
  },

  /** For Reproduce Docker image: rebuild what an image's labels describe. */
  reproduce(source, image) {
    const config = imageConfig(image);
    const plan = planFromLabels(config.config.Labels ?? {});
    plan.variants = variantsOf(
      fs.readFileSync(path.join(source, "docker/Dockerfile"), "utf8"),
    ).slice(0, 1);
    const planFile = "reproduce-plan.json";
    writeJson(planFile, plan);
    commands.apply(source, planFile);
    commands.build(source, planFile);
    const [variant] = readJson(planFile).variants;
    if (
      JSON.stringify(variant.layers) !== JSON.stringify(config.rootfs.diff_ids)
    ) {
      throw new Error(`the build does not match ${image}`);
    }
    console.log(`${image} was reproduced from its source`);
  },
};

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [name, ...args] = process.argv.slice(2);
  if (!commands[name]) {
    console.error(
      `usage: image-rebuild.mjs <${Object.keys(commands).join("|")}>`,
    );
    process.exit(2);
  }
  try {
    await commands[name](...args);
  } catch (error) {
    console.error(error?.message ?? error);
    process.exit(1);
  }
}
