// Pure helpers for the plugin check: what a plugin shows, who an error
// belongs to, and how a run is graded and written down.
import fs from "node:fs";
import path from "node:path";

export function parseArgs(argv) {
  const out = {
    url: null,
    api: null,
    start: false,
    localPlugins: [],
    plugins: null,
    all: false,
    host: null,
    out: path.resolve("plugin-check-report"),
    user: null,
    pass: null,
    keep: false,
    settle: 4000,
    wait: 20_000,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      return value;
    };
    if (arg === "--url") out.url = next().replace(/\/+$/, "");
    else if (arg === "--api") out.api = next().replace(/\/+$/, "");
    else if (arg === "--start") out.start = true;
    else if (arg === "--local-plugins") out.localPlugins.push(next());
    else if (arg === "--plugin")
      out.plugins = next()
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
    else if (arg === "--all") out.all = true;
    else if (arg === "--host") out.host = next();
    else if (arg === "--out") out.out = path.resolve(next());
    else if (arg === "--user") out.user = next();
    else if (arg === "--pass") out.pass = next();
    else if (arg === "--keep") out.keep = true;
    else if (arg === "--settle") out.settle = Number(next());
    else if (arg === "--wait") out.wait = Number(next());
    else throw new Error(`Unknown option ${arg}`);
  }
  if (!out.url && !out.start) throw new Error("Pass --url <base> or --start");
  if (out.url && out.start) throw new Error("Pass --url or --start, not both");
  if (!out.all && !out.plugins?.length)
    throw new Error("Pass --plugin <id,...> or --all");
  if (out.start && !out.localPlugins.length)
    throw new Error("--start needs --local-plugins <folder>");
  return out;
}

/** A dotted key in a plugin's locale file, or null. */
export function lookup(locale, key) {
  if (!key) return null;
  if (locale && typeof locale[key] === "string") return locale[key];
  let node = locale;
  for (const part of key.split(".")) {
    if (!node || typeof node !== "object") return null;
    node = node[part];
  }
  return typeof node === "string" ? node : null;
}

/** Every place a plugin draws something, with the label a user sees. */
export function surfacesOf(summary, locale) {
  const c = summary.contributes ?? {};
  const label = (key, fallback) => lookup(locale, key) ?? fallback;
  const pages = [];
  const hostTools = [];
  for (const tab of c.tabs ?? []) {
    const from = tab.openFrom ?? [];
    const entry = { id: tab.id, label: label(tab.titleKey, tab.id) };
    if (from.includes("host-context-menu")) hostTools.push(entry);
    if (
      from.includes("rail") ||
      (from.includes("palette") && !from.includes("host-context-menu"))
    )
      pages.push(entry);
  }
  const cards = (c.dashboardCards ?? []).map((card) => ({
    id: card.id,
    label: label(card.titleKey, card.id),
  }));
  const settings = c.settings ?? {};
  return {
    pages,
    hostTools,
    cards,
    settings: !!settings.user?.length || !!settings.admin?.length,
    hostSettings: !!settings.host,
  };
}

/** The plugin a URL belongs to, from its asset or route path. */
export function pluginOfUrl(url) {
  if (!url) return null;
  const match =
    /\/(?:plugin-assets|plugins|plugin-api)\/([a-z0-9][a-z0-9-]*)\//.exec(url);
  return match ? match[1] : null;
}

/** Noise every page load has, never a plugin's fault. */
const NOISE = [
  /Download the React DevTools/,
  /ResizeObserver loop/,
  /net::ERR_ABORTED/,
  /favicon/,
];

export function isNoise(text) {
  return NOISE.some((re) => re.test(text));
}

/**
 * The grade for one plugin from what each surface showed.
 * broken: did not start, a surface crashed or never drew.
 * flaws: drew, but with errors, failed calls or a missing entry.
 */
export function grade(result) {
  const reasons = [];
  let broken = false;
  if (result.state && result.state !== "active") {
    broken = true;
    reasons.push(
      `state ${result.state}${result.lastError ? `: ${result.lastError}` : ""}`,
    );
  }
  if (result.needsUpdate) {
    broken = true;
    reasons.push("needs an update");
  }
  for (const s of result.surfaces ?? []) {
    const where = `${s.kind} ${s.label}`;
    if (s.outcome === "crashed" || s.outcome === "not-responding") {
      broken = true;
      reasons.push(`${where}: ${s.outcome}`);
    } else if (s.outcome === "placeholder" && s.status === "missing") {
      // Running, but this view is off inside the plugin (a switch, a role).
      reasons.push(`${where}: not offered right now`);
    } else if (s.outcome === "placeholder") {
      broken = true;
      reasons.push(`${where}: ${s.detail || "placeholder"}`);
    } else if (s.outcome === "skipped" || s.outcome === "loading") {
      reasons.push(`${where}: ${s.detail || s.outcome}`);
    } else if (s.outcome === "missing") {
      reasons.push(`${where}: no way to open it`);
    } else if (s.outcome === "empty") {
      reasons.push(`${where}: drew nothing`);
    } else if (s.outcome === "error") {
      broken = true;
      reasons.push(`${where}: ${s.detail}`);
    }
    for (const e of s.errors ?? []) reasons.push(`${where}: ${e}`);
    for (const f of s.failed ?? []) reasons.push(`${where}: ${f}`);
  }
  const verdict = broken ? "broken" : reasons.length ? "small flaws" : "works";
  return { verdict, reasons: [...new Set(reasons)] };
}

export function toMarkdown(results, { title = "Plugin check" } = {}) {
  const counts = { works: 0, "small flaws": 0, broken: 0 };
  for (const r of results) counts[r.verdict] = (counts[r.verdict] ?? 0) + 1;
  const lines = [
    `# ${title}`,
    "",
    `${results.length} plugins: ${counts.works} work, ${counts["small flaws"]} with small flaws, ${counts.broken} broken.`,
    "",
    "| Plugin | Verdict | Surfaces | Why |",
    "| --- | --- | --- | --- |",
  ];
  for (const r of [...results].sort((a, b) => a.id.localeCompare(b.id))) {
    const surfaces = (r.surfaces ?? [])
      .map((s) => `${s.kind}:${s.outcome}`)
      .join(", ");
    const why = r.reasons.length
      ? r.reasons
          .slice(0, 6)
          .map((x) => x.replace(/\|/g, "/").replace(/\s+/g, " ").slice(0, 160))
          .join("; ")
      : "";
    lines.push(`| ${r.id} | ${r.verdict} | ${surfaces || "none"} | ${why} |`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * The plugin folders to stage: the ones asked for and what they need.
 * builds maps id to repo folder.
 */
export function withDependencies(ids, builds) {
  const picked = new Set();
  const visit = (id) => {
    if (picked.has(id) || !builds.has(id)) return;
    picked.add(id);
    const manifest = readManifest(builds.get(id));
    const deps = manifest?.dependencies;
    if (deps && !Array.isArray(deps))
      for (const dep of Object.keys(deps)) visit(dep);
  };
  for (const id of ids) visit(id);
  return [...picked];
}

function readManifest(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  } catch {
    return null;
  }
}

/** One dashboard line per card, the format core saves. */
export function cardGrid(cards) {
  return cards.map(
    (card, index) =>
      `check_${index}|${card.id}|${(index % 2) * 6}|${Math.floor(index / 2) * 320}|6|300||`,
  );
}
