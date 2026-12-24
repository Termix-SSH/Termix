// Splits src/ui/locales/en.json so the first page load carries only core's
// strings. Each built-in feature's part (features.<id>) loads with it.
//
//   virtual:termix-en             core strings, without "features" and PARTS
//   virtual:termix-en-features    { <id>: () => import(<that feature's strings>) }
//   virtual:termix-en-part/<key>  a core part only a screen that loads later
//                                 needs, added by src/ui/i18n/parts. A key
//                                 under features.<id> leaves that feature's part
import fs from "node:fs";
import path from "node:path";

const CORE = "virtual:termix-en";
const FEATURES = "virtual:termix-en-features";
const ONE = "virtual:termix-en-feature/";
const PART = "virtual:termix-en-part/";
const PARTS = [
  "admin",
  "appLock",
  "bulkEditForm",
  "connectRequest",
  "connectionDetails",
  "credentialChecks",
  "credentials",
  "deviceSystem",
  "diagnostics",
  "diskSpace",
  "editConflict",
  "editorLint",
  "features.docker.docker.details",
  "features.snippets.history",
  "features.snippets.schedule",
  "features.ssh-terminal.terminalLook",
  "hostLinkDialog",
  "hostSources",
  "hostStatsNotes",
  "jobSpeed",
  "knownHosts",
  "loginChange",
  "networkScanForm",
  "offlinePage",
  "plugins.capabilities",
  "plugins.manager",
  "serverBackup",
  "settings.about",
  "settings.account",
  "settings.device",
  "settings.look",
  "settings.security",
  "settings.shortcuts",
  "settings.sync",
  "settings.updates",
  "settings.users",
  "smartFolderForm",
  "themeEditor",
  "trash",
];
/** Strings of a part that core shows before that screen loads. */
const KEPT = {
  admin: [
    "adminHostBypass",
    "allowPasswordLogin",
    "allowPasswordReset",
    "allowRegistration",
    "changeHeld",
    "credentialStorage",
    "credentialStorageOff",
    "externalAutoProvision",
    "forceHttps",
    "hostKeyTrust",
    "hostTags",
    "logLevel",
    "notificationPrivateEndpoints",
    "secondFactorAfterExternalLogin",
    "sectionAccess",
    "sectionApiKeys",
    "sectionAuditLog",
    "sectionInvites",
    "sectionRoles",
    "sectionSessions",
    "sectionSsl",
    "sectionUsers",
    "sessionTimeout",
    "signupApproval",
  ],
  credentials: [
    "deleteCredentialConfirm",
    "deleteSelected",
    "deletedCredential",
    "failedToDeleteCredential",
    "keyPassword",
    "knownHosts",
    "password",
    "share",
    "sshKey",
    "sshPrivateKey",
    "uploadPrivateKeyFile",
  ],
  deviceSystem: ["hostShortcuts", "notifications", "shortcut", "startAtLogin"],
  diagnostics: ["makeReport", "slowBoot"],
  "plugins.manager": ["browsePlugins", "developer"],
  "settings.account": ["exportImport"],
  "settings.look": ["density", "ownTheme", "ownThemeHint"],
  "settings.security": ["dashboardAccess"],
  "settings.updates": [
    "allPlugins",
    "askBody",
    "askTitle",
    "sendFeedback",
    "termixBetas",
    "thisVersion",
  ],
};

const find = (tree, keys) => keys.reduce((level, key) => level?.[key], tree);

/** Takes a part out of the core strings, except what core needs itself. */
function cut(core, part) {
  const keys = part.split(".");
  const last = keys.pop();
  const parent = find(core, keys);
  const strings = parent?.[last];
  if (!strings) return;
  delete parent[last];
  const kept = (KEPT[part] ?? []).filter((key) => key in strings);
  if (kept.length)
    parent[last] = Object.fromEntries(kept.map((key) => [key, strings[key]]));
}

export function localeSplit(root = process.cwd()) {
  const file = path.join(root, "src/ui/locales/en.json");
  const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
  return {
    name: "termix-locale-split",
    resolveId(id) {
      if (
        id === CORE ||
        id === FEATURES ||
        id.startsWith(ONE) ||
        id.startsWith(PART)
      )
        return `\0${id}`;
      return null;
    },
    load(id) {
      if (!id.startsWith("\0virtual:termix-en")) return null;
      this.addWatchFile(file);
      const en = read();
      const name = id.slice(1);
      if (name === CORE) {
        const { features: _features, ...core } = en;
        for (const part of PARTS) cut(core, part);
        return `export default ${JSON.stringify(core)};`;
      }
      if (name === FEATURES) {
        const ids = Object.keys(en.features ?? {});
        const rows = ids.map(
          (key) =>
            `${JSON.stringify(key)}: () => import(${JSON.stringify(ONE + key)})`,
        );
        return `export default {${rows.join(",")}};`;
      }
      if (name.startsWith(PART)) {
        const part = find(en, name.slice(PART.length).split(".")) ?? {};
        return `export default ${JSON.stringify(part)};`;
      }
      const key = name.slice(ONE.length);
      for (const part of PARTS)
        if (part.startsWith(`features.${key}.`)) cut(en, part);
      return `export default ${JSON.stringify(en.features?.[key] ?? {})};`;
    },
  };
}
