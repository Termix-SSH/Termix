#!/usr/bin/env node
/**
 * packages/plugin-sdk/stable-api.json is the list of things plugins may rely
 * on: every backend ctx member, every frontend app member, every frame bridge
 * message, the SDK UI exports, the theme tokens frames get, and the service
 * ids, slots, actions and extensions core promises to keep.
 *
 * Adding is always fine. Removing an entry or changing its shape needs a
 * deprecations entry first: either its reason says "security", or its
 * removeAfter date is at least 6 months after its deprecated date and that
 * date has passed. scripts/stable-api.test.ts checks this inside npm test.
 *
 * PLUGIN-API.md next to it is the same list for people, written together.
 *
 *   node scripts/stable-api.cjs --write   regenerate both files
 *   node scripts/stable-api.cjs           check it
 *
 * --write --force takes changed entries anyway. Only use it when nothing
 * real changed (a TypeScript update printing a type another way) and say so
 * in the commit.
 */

const fs = require("node:fs");
const path = require("node:path");
const { exportSignatures } = require("./lib/sdk-ui-signatures.cjs");
const { renderApiDoc } = require("./lib/plugin-api-doc.cjs");

const ROOT = path.resolve(__dirname, "..");
const SDK = path.join(ROOT, "packages", "plugin-sdk");
const FILE = path.join(SDK, "stable-api.json");
const DOC = path.join(SDK, "PLUGIN-API.md");
const BRIDGE = path.join(SDK, "bridge-contract.json");
const THEME_TOKENS = path.join(
  ROOT,
  "src",
  "ui",
  "plugin-host",
  "frames",
  "frame-theme-tokens.ts",
);

/**
 * Ids plugins use that core or its built-in features answer for. Nothing in
 * code lists them in one place yet, so they are written here.
 */
const PROMISED = {
  services: [
    "ai.tasks",
    "automations.access",
    "coolify.client",
    "databases.logins",
    "dns.records",
    "docker.containers",
    "docker.events",
    "files.sftp",
    "fleets.access",
    "haw.vms",
    "homepage.items",
    "host-metrics.viewers",
    "network-topology.graph",
    "openbao-secrets.store",
    "out-of-band.power",
    "privileged-access.hosts",
    "remote-desktop.console",
    "reverse-proxy.endpoints",
    "sessions.live",
    "snippets.access",
    "storage-health.access",
    "terminal.history",
    "tunnels.access",
    "wake-on-lan.send",
    "workspaces.saved",
  ],
  slots: [
    "connections.sections",
    "credentials.badges",
    "credentials.rowActions",
    "dashboard.hostRow",
    "dashboard.hostRowBadge",
    "homepage.hostMetrics",
    "host-metrics.managers",
    "host-page.tiles",
    "hosts.importMenu",
    "shell.overlay",
    "tab.inline",
    "tab.menu",
    "tabbar.actions",
    "terminal.overlay",
    "terminal.sidePanel",
    "terminal.toolbar",
    "terminal.toolbarStatus",
  ],
  uses: [
    "alerts.openChannels",
    "auth.enrollment",
    "files.openEditor",
    "files.openHost",
    "homepage.widgets",
    "host-metrics.managers",
    "remote-desktop.sidePanel",
    "session.remoteDisplay",
    "session.remoteDisplay.token",
    "shell.overlay",
    "shell.rightEdge",
    "snippets.extractInputs",
    "snippets.list",
    "terminal.listSessions",
    "terminal.open",
    "terminal.overlay",
    "terminal.resolveTheme",
    "terminal.sendToActive",
    "terminal.sendToSession",
    "terminal.sidePanel",
    "terminal.toolbar",
    "terminal.view",
    "tunnels.views",
  ],
  actions: [
    "alerts.openChannels",
    "files.openHost",
    "host-metrics.disk",
    "snippets.extractInputs",
    "snippets.list",
    "terminal.listSessions",
    "terminal.open",
    "terminal.resolveTheme",
    "terminal.sendToActive",
    "terminal.sendToSession",
  ],
  extensions: ["homepage.widgets", "tunnels.views"],
};

const SECTIONS = [
  "ctx",
  "app",
  "bridge",
  "ui",
  "themeTokens",
  ...Object.keys(PROMISED),
];

function clean(text) {
  return text.replace(/import\("[^"]*"\)\./g, "").replace(/\s+/g, " ");
}

/**
 * Members of an SDK interface with their types, going into members whose
 * type is another SDK object (ctx.hosts.list, ctx.manifest.id) up to three
 * levels deep. Doc comments go into comments when it is given.
 */
function memberSignatures(file, name, maxDepth = 3, comments = {}) {
  const ts = require("typescript");
  const parsed = ts.getParsedCommandLineOfConfigFile(
    path.join(SDK, "tsconfig.json"),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  const program = ts.createProgram([file], {
    ...(parsed?.options ?? {}),
    // The saved signatures are written without null and undefined, and an
    // optional object is only walked into that way.
    strict: false,
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const declaration = source.statements.find(
    (node) => ts.isInterfaceDeclaration(node) && node.name.text === name,
  );
  if (!declaration) throw new Error(`No interface ${name} in ${file}`);
  const flags =
    ts.TypeFormatFlags.NoTruncation |
    ts.TypeFormatFlags.WriteArrowStyleSignature;
  const sdkSrc = path.join(SDK, "src") + path.sep;
  const fromSdk = (type) =>
    (type.aliasSymbol ?? type.getSymbol())?.declarations?.some((node) =>
      path.resolve(node.getSourceFile().fileName).startsWith(sdkSrc),
    ) ?? false;
  const out = {};
  const visit = (type, prefix, depth) => {
    for (const prop of checker.getPropertiesOfType(type)) {
      const id = prefix + prop.getName();
      const at = prop.valueDeclaration ?? prop.declarations?.[0] ?? source;
      const propType = checker.getTypeOfSymbolAtLocation(prop, at);
      const optional = prop.flags & ts.SymbolFlags.Optional ? "?" : "";
      const calls = propType.getCallSignatures();
      const nested =
        depth < maxDepth &&
        fromSdk(propType) &&
        !propType.isUnion() &&
        checker.getPropertiesOfType(propType).length > 0;
      let text;
      if (calls.length > 0) {
        text = calls
          .map((sig) => checker.signatureToString(sig, undefined, flags))
          .join(" & ");
      } else if (nested) {
        text = "object";
      } else {
        text = checker.typeToString(propType, undefined, flags);
      }
      out[id] = optional + clean(text);
      comments[id] = ts.displayPartsToString(
        prop.getDocumentationComment(checker),
      );
      if (nested) visit(propType, `${id}.`, depth + 1);
    }
  };
  visit(
    checker.getDeclaredTypeOfSymbol(
      checker.getSymbolAtLocation(declaration.name),
    ),
    "",
    1,
  );
  return out;
}

function bridgeSignatures(contract) {
  const out = {
    channel: contract.channel,
    version: String(contract.version),
  };
  for (const [name, shape] of Object.entries(contract.envelopes)) {
    out[`envelope.${name}`] = JSON.stringify(shape);
  }
  for (const [name, value] of Object.entries(contract.limits)) {
    out[`limit.${name}`] = String(value);
  }
  out.roles = contract.roles.join(" ");
  for (const [name, keys] of Object.entries(contract.types)) {
    out[`type.${name}`] = keys.join(" ");
  }
  for (const [name, entry] of Object.entries(contract.frameCalls)) {
    out[`call.${name}`] = JSON.stringify(entry);
  }
  for (const [name, entry] of Object.entries(contract.frameEvents)) {
    out[`frameEvent.${name}`] = JSON.stringify(entry);
  }
  for (const [name, entry] of Object.entries(contract.shellEvents)) {
    out[`shellEvent.${name}`] = JSON.stringify(entry);
  }
  for (const [name, entry] of Object.entries(contract.shellCalls)) {
    out[`shellCall.${name}`] = JSON.stringify(entry);
  }
  return out;
}

function uiSignatures() {
  const out = {};
  for (const line of exportSignatures().split("\n")) {
    const match = /^(\S+) \((value|type)\): (.*)$/.exec(line);
    if (match) out[match[1]] = `${match[2]}: ${match[3]}`;
  }
  return out;
}

function themeTokens() {
  const text = fs.readFileSync(THEME_TOKENS, "utf8");
  const body = /FRAME_THEME_TOKENS[^{]*\{([\s\S]*?)\n\}/.exec(text);
  if (!body) throw new Error("Cannot find FRAME_THEME_TOKENS");
  const out = {};
  for (const match of body[1].matchAll(
    /["']?([\w-]+)["']?\s*:\s*["']([\w-]+)["']/g,
  )) {
    const kitName = match[1];
    out[`--${kitName}`] =
      kitName === "font-ui"
        ? "font"
        : kitName === "radius"
          ? "length"
          : "color";
  }
  return out;
}

const sorted = (object) =>
  Object.fromEntries(
    Object.entries(object).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );

/** What the code offers now, one map per section. */
function generate(comments = { ctx: {}, app: {} }) {
  const contract = JSON.parse(fs.readFileSync(BRIDGE, "utf8"));
  const api = {
    ctx: memberSignatures(
      path.join(SDK, "src", "backend.ts"),
      "PluginContext",
      3,
      comments.ctx,
    ),
    app: memberSignatures(
      path.join(SDK, "src", "frontend.ts"),
      "TermixApp",
      3,
      comments.app,
    ),
    bridge: bridgeSignatures(contract),
    ui: uiSignatures(),
    themeTokens: themeTokens(),
  };
  for (const [section, ids] of Object.entries(PROMISED)) {
    api[section] = Object.fromEntries(ids.map((id) => [id, "promised"]));
  }
  for (const section of SECTIONS) api[section] = sorted(api[section]);
  return api;
}

function flatten(api) {
  const out = new Map();
  for (const section of SECTIONS) {
    for (const [id, value] of Object.entries(api[section] ?? {})) {
      out.set(`${section}:${id}`, value);
    }
  }
  return out;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function parseDay(text) {
  if (typeof text !== "string" || !DAY.test(text)) return null;
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function addMonths(date, months) {
  const next = new Date(date.getTime());
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

/** Problems with the deprecations list itself. */
function deprecationProblems(deprecations) {
  const problems = [];
  if (!Array.isArray(deprecations)) return ["deprecations must be a list"];
  for (const [index, entry] of deprecations.entries()) {
    const where = `deprecations[${index}]`;
    if (!entry || typeof entry !== "object") {
      problems.push(`${where} must be an object`);
      continue;
    }
    if (typeof entry.id !== "string" || !/^[A-Za-z]+:\S+$/.test(entry.id)) {
      problems.push(`${where}.id must look like "ctx:hosts.list"`);
    } else if (!SECTIONS.includes(entry.id.split(":")[0])) {
      problems.push(`${where}.id names an unknown section`);
    }
    if (!parseDay(entry.deprecated)) {
      problems.push(`${where}.deprecated must be a YYYY-MM-DD date`);
    }
    if (entry.removeAfter !== undefined && !parseDay(entry.removeAfter)) {
      problems.push(`${where}.removeAfter must be a YYYY-MM-DD date`);
    }
    if (typeof entry.reason !== "string" || entry.reason.trim() === "") {
      problems.push(`${where}.reason is required`);
    }
  }
  return problems;
}

/** Whether a deprecations entry lets its id go away or change today. */
function deprecationAllows(entry, today = new Date()) {
  if (!entry) return false;
  if (/\bsecurity\b/i.test(entry.reason ?? "")) return true;
  const deprecated = parseDay(entry.deprecated);
  const removeAfter = parseDay(entry.removeAfter);
  if (!deprecated || !removeAfter) return false;
  if (removeAfter < addMonths(deprecated, 6)) return false;
  return today.getTime() >= removeAfter.getTime();
}

/**
 * Compares the saved file with the code. "breaking" entries were removed or
 * changed without a deprecation that allows it; "stale" ones just mean the
 * file needs --write (an addition, or an allowed removal or change).
 */
function compare(saved, current, today = new Date()) {
  const before = flatten(saved);
  const after = flatten(current);
  const deprecations = new Map(
    (saved.deprecations ?? []).map((entry) => [entry.id, entry]),
  );
  const breaking = [];
  const stale = [];
  for (const [id, value] of before) {
    const now = after.get(id);
    if (now === value) continue;
    const kind = now === undefined ? "removed" : "changed";
    const item = { id, kind, before: value, after: now };
    if (deprecationAllows(deprecations.get(id), today)) stale.push(item);
    else breaking.push(item);
  }
  for (const [id, value] of after) {
    if (!before.has(id)) stale.push({ id, kind: "added", after: value });
  }
  return { breaking, stale };
}

function load() {
  return JSON.parse(fs.readFileSync(FILE, "utf8"));
}

const COMMENT =
  'Generated by scripts/stable-api.cjs. What plugins may rely on. Adding is always fine. Removing an entry or changing its shape needs a deprecations entry ({ id: "section:name", deprecated, removeAfter, reason, replacement? }) whose reason says security, or whose removeAfter is at least 6 months after deprecated and has passed.';

/** The new file: the code's entries, keeping the saved deprecations. */
function build(saved, current, today = new Date(), force = false) {
  const { breaking } = saved
    ? compare(saved, current, today)
    : { breaking: [] };
  const blocked = force
    ? breaking.filter((item) => item.kind === "removed")
    : breaking;
  if (blocked.length > 0) {
    const error = new Error(
      `Stable API entries removed or changed without a deprecation:\n${blocked
        .map((item) => `  ${item.kind} ${item.id}`)
        .join("\n")}`,
    );
    error.breaking = blocked;
    throw error;
  }
  const next = { $comment: COMMENT, deprecations: saved?.deprecations ?? [] };
  for (const section of SECTIONS) {
    if (current[section]) next[section] = current[section];
  }
  return next;
}

function main() {
  const comments = { ctx: {}, app: {} };
  const current = generate(comments);
  const doc = renderApiDoc(current, comments);
  const saved = fs.existsSync(FILE) ? load() : null;
  if (process.argv.includes("--write")) {
    const next = build(
      saved,
      current,
      new Date(),
      process.argv.includes("--force"),
    );
    fs.writeFileSync(FILE, `${JSON.stringify(next, null, 2)}\n`);
    fs.writeFileSync(DOC, doc);
    console.log(
      `Wrote ${path.relative(ROOT, FILE)} and ${path.relative(ROOT, DOC)}`,
    );
    return;
  }
  if (!saved) {
    console.error(
      `${path.relative(ROOT, FILE)} is missing. Run: node scripts/stable-api.cjs --write`,
    );
    process.exit(1);
  }
  const problems = deprecationProblems(saved.deprecations);
  const { breaking, stale } = compare(saved, current);
  for (const problem of problems) console.error(problem);
  for (const item of breaking) {
    console.error(`${item.kind} without a deprecation: ${item.id}`);
  }
  for (const item of stale) console.error(`${item.kind}: ${item.id}`);
  const docStale = !fs.existsSync(DOC) || fs.readFileSync(DOC, "utf8") !== doc;
  if (docStale) console.error(`${path.relative(ROOT, DOC)} is out of date`);
  if ((stale.length > 0 || docStale) && breaking.length === 0) {
    console.error("Run: node scripts/stable-api.cjs --write");
  }
  if (
    problems.length > 0 ||
    breaking.length > 0 ||
    stale.length > 0 ||
    docStale
  ) {
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = {
  PROMISED,
  SECTIONS,
  FILE,
  DOC,
  build,
  compare,
  deprecationAllows,
  deprecationProblems,
  flatten,
  generate,
  load,
  memberSignatures,
};
