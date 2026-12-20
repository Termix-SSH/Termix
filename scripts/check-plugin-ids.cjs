#!/usr/bin/env node
/**
 * Core names only the features built into it.
 *
 * A built-in feature is a folder under src/backend/features/ with a
 * manifest.ts. Core may spell those ids anywhere. Any other plugin id fails:
 * a bare literal ("docker"), a plugin route ("/plugin-api/docker/..."), or an
 * action, slot or permission id that starts with one ("docker.open"). What
 * core needs from a plugin comes through the registries instead. Regex
 * literals are read too, so /^\/plugin-api\/docker/ counts the same as
 * "/plugin-api/docker".
 *
 * Plugin ids are every official one, listed below. electron/ and
 * vite.config.ts are read as well.
 *
 * src/backend/tests, src/ui/tests and src/ui/locales are exempt, and so is
 * src/backend/upgrade/: data moves have to name the plugin each piece of data
 * moves to.
 *
 * A few ids are also plain core words: the host "notes" column, the data
 * "backups" folder, the node "dns" module and the host's "uptime" and
 * "firewall" cards in Host Metrics. On their own they are not
 * counted, but their routes and dotted ids ("notes.list") still are.
 */

const fs = require("node:fs");
const path = require("node:path");

const CORE_WORDS = new Set(["notes", "backups", "dns", "uptime", "firewall"]);

const OFFICIAL_IDS = [
  "acme-ssl",
  "ai",
  "alerts",
  "ansible",
  "audit-tools",
  "automations",
  "backups",
  "certificates",
  "classic-layout",
  "classic-themes",
  "cloud-providers",
  "credential-tools",
  "cron",
  "databases",
  "dns",
  "docker",
  "file-manager",
  "firewall",
  "fleets",
  "git",
  "homepage",
  "host-layout",
  "host-metrics",
  "host-status",
  "hosts-config",
  "import-export",
  "ip-kvm",
  "kubernetes",
  "ldap",
  "log-search",
  "login-security",
  "network-devices",
  "network-topology",
  "notes",
  "object-storage",
  "operations-center",
  "opkssh",
  "original-layout",
  "out-of-band",
  "package-manager",
  "privileged-access",
  "process-manager",
  "proxmox",
  "remote-desktop",
  "reverse-proxy",
  "samba",
  "scim",
  "secret-sources",
  "security-center",
  "serial",
  "service-manager",
  "session-recording",
  "session-sharing",
  "simple-layout",
  "snippets",
  "ssh-terminal",
  "sso",
  "step-ca",
  "storage-health",
  "sync",
  "tailscale",
  "telemetry",
  "terminal-layout",
  "termix-identity",
  "tmux-monitor",
  "totp",
  "tunnels",
  "ups-manager",
  "uptime",
  "user-manager",
  "vault",
  "virtual-machines",
  "wake-on-lan",
  "wall-display",
  "warpgate",
  "web-endpoint",
  "web-servers",
  "webauthn",
  "wireguard",
  "workspaces",
];

function paths(root) {
  const src = path.join(root, "src");
  return {
    root,
    src,
    extra: [path.join(root, "electron"), path.join(root, "vite.config.ts")],
    features: path.join(src, "backend", "features"),
    exempt: [
      path.join(src, "backend", "upgrade"),
      path.join(src, "backend", "tests"),
      path.join(src, "ui", "tests"),
      path.join(src, "ui", "locales"),
    ],
  };
}

/** Ids of the features built into core: folders with a manifest.ts. */
function builtInIds(featuresDir) {
  if (!fs.existsSync(featuresDir)) return new Set();
  return new Set(
    fs
      .readdirSync(featuresDir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          fs.existsSync(path.join(featuresDir, entry.name, "manifest.ts")),
      )
      .map((entry) => entry.name),
  );
}

function pluginIds(builtIn) {
  const ids = new Set(OFFICIAL_IDS);
  for (const id of builtIn) ids.delete(id);
  return ids;
}

function walk(dir, exempt, out) {
  if (exempt.includes(dir) || !fs.existsSync(dir)) return out;
  if (fs.statSync(dir).isFile()) {
    out.push(dir);
    return out;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // A frozen copy of an old plugin bundle that phones still load.
      if (entry.name === "node_modules" || entry.name === "mobile-frame")
        continue;
      walk(full, exempt, out);
    } else if (/\.(tsx?|mjs|cjs|jsx?)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Every string literal in a file, template literals included. */
function literals(source) {
  const out = [];
  const pattern =
    /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  for (const match of source.matchAll(pattern)) {
    out.push(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return out;
}

/**
 * Every regex literal in a file, with escaped slashes undone, so a pattern
 * reads the way the path it matches does.
 */
function regexLiterals(source) {
  const out = [];
  const pattern =
    /(^|[=(,:[!&|?{};]|\breturn)\s*\/((?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+)\/[dgimsuyv]*/gm;
  for (const match of source.matchAll(pattern)) {
    const body = match[2];
    // A comment, not a pattern.
    if (body.startsWith("/") || body.startsWith("*")) continue;
    out.push(body.replace(/\\(.)/g, "$1"));
  }
  return out;
}

function scan(root = path.resolve(__dirname, "..")) {
  const { src, features, extra, exempt } = paths(root);
  const ids = pluginIds(builtInIds(features));
  const found = {};
  const add = (file, what) => {
    const key = path.relative(root, file).replaceAll("\\", "/");
    (found[key] ??= new Set()).add(what);
  };

  const files = walk(src, exempt, []);
  for (const target of extra) walk(target, exempt, files);
  for (const file of files) {
    // A line marked "plugin-id-ok" names a plugin on purpose, such as a key
    // an older release stored; the marker has to say why.
    const source = fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => !/plugin-id-ok: \S/.test(line))
      .join("\n");
    for (const text of literals(source)) {
      if (ids.has(text) && !CORE_WORDS.has(text)) add(file, text);
      for (const route of text.matchAll(
        /\/plugin-(?:api|ws|assets)\/([a-z0-9-]+)/g,
      )) {
        if (ids.has(route[1])) add(file, route[0]);
      }
      const prefix = /^([a-z][a-z0-9-]*)\.[a-zA-Z]/.exec(text);
      if (prefix && ids.has(prefix[1])) add(file, text);
    }
    for (const pattern of regexLiterals(source)) {
      for (const route of pattern.matchAll(
        /\/plugin-(?:api|ws|assets)\/([a-z0-9-]+)/g,
      )) {
        if (ids.has(route[1])) add(file, `/${pattern}/`);
      }
      if (ids.has(pattern.replace(/^\^|\$$/g, ""))) {
        add(file, `/${pattern}/`);
      }
    }
  }
  return Object.fromEntries(
    Object.entries(found).map(([file, set]) => [file, [...set].sort()]),
  );
}

function main() {
  const found = scan();
  const entries = Object.entries(found);
  if (process.argv.includes("--list")) {
    console.log(JSON.stringify(found, null, 2));
    return;
  }
  if (entries.length > 0) {
    console.error(
      "Core names plugins that are not built in; reach them through a registry:",
    );
    for (const [file, list] of entries) {
      console.error(`  ${file}: ${list.join(", ")}`);
    }
    process.exit(1);
  }
}

if (require.main === module) main();

module.exports = { scan, regexLiterals, builtInIds };
