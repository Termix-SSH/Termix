#!/usr/bin/env node
/**
 * Builds termix-old-plugins.tar, the file offline servers use to bring back
 * the plugins an older Termix shipped. It holds <id>.tmxplug and
 * <id>.tmxplug.sig for every official plugin that is not built into core and
 * is not a retired look, at the newest version this core can run.
 *
 * Files come through the authenticated GitHub API (the asset endpoint with
 * Accept: application/octet-stream), so building it does not count as a
 * download. Each asset's API digest and the downloaded bytes must match the
 * sha256 the official index lists. The .sig is the index's chain signature,
 * the same text a normal download keeps next to the file.
 *
 *   node scripts/build-old-plugins.mjs --out dist/termix-old-plugins.tar
 *     [--index <file or url>] [--version 27.1.0]
 *
 * Reads GH_TOKEN (or GITHUB_TOKEN).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import semver from "semver";
import * as tar from "tar";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.github.com";
export const OFFICIAL_INDEX =
  "https://raw.githubusercontent.com/Termix-SSH/Termix-Registry/main/official/index.json";
export const OUT_NAME = "termix-old-plugins.tar";

/** Ids of the features built into core, from src/backend/features/<id>. */
export function builtInIds(root = ROOT) {
  const dir = path.join(root, "src/backend/features");
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        fs.existsSync(path.join(dir, entry.name, "manifest.ts")),
    )
    .map((entry) => entry.name)
    .sort();
}

/** The plugin API versions this core runs, from the SDK source. */
export function pluginApiVersions(root = ROOT) {
  const source = fs.readFileSync(
    path.join(root, "packages/plugin-sdk/src/manifest.ts"),
    "utf8",
  );
  const read = (name) =>
    new RegExp(`export const ${name} = "([^"]+)"`).exec(source)?.[1];
  return [read("PLUGIN_API_VERSION"), read("LEGACY_PLUGIN_API_VERSION")].filter(
    Boolean,
  );
}

/** Whether this core can run a release, like canRunRelease in core. */
export function canRun(release, { coreVersion, apiVersions }) {
  const majors = apiVersions.map((v) => String(semver.major(v)));
  const apiMajor = semver.coerce(String(release.api ?? ""))?.major;
  if (apiMajor === undefined || !majors.includes(String(apiMajor)))
    return false;
  const engine = release.engine ?? {};
  if (
    engine.api &&
    !apiVersions.some((v) =>
      semver.satisfies(v, engine.api, { includePrerelease: true }),
    )
  )
    return false;
  if (
    engine.termix &&
    !semver.satisfies(coreVersion, engine.termix, { includePrerelease: true })
  )
    return false;
  return true;
}

const isLook = (plugin) =>
  (plugin.contributes ?? []).some((c) => c === "layouts" || c === "themes");

/**
 * The release to pack for each old plugin: newest stable this core can run.
 * Plugins with none are listed in skipped.
 */
export function pickReleases(index, options) {
  const builtIn = new Set(options.builtIn);
  const picked = [];
  const skipped = [];
  for (const plugin of index.plugins ?? []) {
    if (builtIn.has(plugin.id)) continue;
    if (isLook(plugin)) {
      skipped.push({ id: plugin.id, reason: "retired look" });
      continue;
    }
    // gated holds releases older cores skip; core reads both.
    const release = [...(plugin.versions ?? []), ...(plugin.gated ?? [])]
      .filter((v) => semver.valid(v.version) && !semver.prerelease(v.version))
      .filter((v) => canRun(v, options))
      .sort((a, b) => semver.rcompare(a.version, b.version))[0];
    if (!release) {
      skipped.push({ id: plugin.id, reason: "no release this core can run" });
      continue;
    }
    const chain = (release.signatures ?? [])
      .map((s) => {
        const cert = (index.certs ?? []).find(
          (c) => c?.signed?.keyId === s.keyId,
        );
        return cert ? { v: 2, keyId: s.keyId, sig: s.sig, cert } : null;
      })
      .filter(Boolean);
    if (chain.length === 0) {
      skipped.push({ id: plugin.id, reason: "no chain signature" });
      continue;
    }
    picked.push({
      id: plugin.id,
      version: release.version,
      url: release.url,
      sha256: release.sha256,
      sig: JSON.stringify(chain[0]),
    });
  }
  return { picked, skipped };
}

/** owner, repo, tag and asset name from a release download URL. */
export function parseReleaseUrl(url) {
  const match =
    /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/?#]+)$/.exec(
      url,
    );
  if (!match) throw new Error(`not a GitHub release URL: ${url}`);
  return {
    owner: match[1],
    repo: match[2],
    tag: decodeURIComponent(match[3]),
    name: decodeURIComponent(match[4]),
  };
}

async function api(
  fetchImpl,
  token,
  url,
  accept = "application/vnd.github+json",
) {
  const response = await fetchImpl(url, {
    headers: {
      Accept: accept,
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "termix-old-plugins",
    },
    redirect: "follow",
  });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
}

/** Downloads one picked release through the API and checks it. */
export async function fetchPackage(item, { token, fetchImpl = fetch }) {
  const { owner, repo, tag, name } = parseReleaseUrl(item.url);
  const release = await (
    await api(
      fetchImpl,
      token,
      `${API}/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`,
    )
  ).json();
  const asset = (release.assets ?? []).find((a) => a.name === name);
  if (!asset) throw new Error(`${item.id}: ${name} is not on ${tag}`);
  if (asset.digest !== `sha256:${item.sha256}`) {
    throw new Error(
      `${item.id}: the asset digest ${asset.digest ?? "(none)"} does not match the index`,
    );
  }
  const response = await api(
    fetchImpl,
    token,
    `${API}/repos/${owner}/${repo}/releases/assets/${asset.id}`,
    "application/octet-stream",
  );
  const buffer = Buffer.from(await response.arrayBuffer());
  const digest = crypto.createHash("sha256").update(buffer).digest("hex");
  if (digest !== item.sha256) {
    throw new Error(`${item.id}: the downloaded file does not match the index`);
  }
  return buffer;
}

/** Writes the tar from { id, buffer, sig } items. */
export async function writeTar(items, out) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "old-plugins-"));
  try {
    const names = [];
    for (const item of items) {
      fs.writeFileSync(path.join(dir, `${item.id}.tmxplug`), item.buffer);
      fs.writeFileSync(path.join(dir, `${item.id}.tmxplug.sig`), item.sig);
      names.push(`${item.id}.tmxplug`, `${item.id}.tmxplug.sig`);
    }
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    await tar.create(
      { file: out, cwd: dir, portable: true, noMtime: true },
      names,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function readIndex(source, fetchImpl) {
  if (/^https:\/\//.test(source)) {
    const response = await fetchImpl(source);
    if (!response.ok) throw new Error(`${source}: HTTP ${response.status}`);
    return response.json();
  }
  return JSON.parse(fs.readFileSync(source, "utf8"));
}

export async function build({
  out,
  index = OFFICIAL_INDEX,
  coreVersion,
  token,
  fetchImpl = fetch,
  root = ROOT,
  log = console.log,
}) {
  if (!token) throw new Error("GH_TOKEN is not set");
  const version =
    coreVersion ??
    JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
      .version;
  const { picked, skipped } = pickReleases(await readIndex(index, fetchImpl), {
    builtIn: builtInIds(root),
    coreVersion: version,
    apiVersions: pluginApiVersions(root),
  });
  const items = [];
  for (const item of picked) {
    items.push({
      ...item,
      buffer: await fetchPackage(item, { token, fetchImpl }),
    });
    log(`${item.id} ${item.version}`);
  }
  for (const item of skipped) log(`skipped ${item.id}: ${item.reason}`);
  await writeTar(items, out);
  log(`Wrote ${out} with ${items.length} plugins`);
  return { packed: items.map((i) => i.id), skipped };
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, "");
    if (key) out[key] = argv[i + 1];
  }
  return out;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const options = args(process.argv.slice(2));
  build({
    out: options.out ?? path.join("dist", OUT_NAME),
    index: options.index,
    coreVersion: options.version,
    token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
