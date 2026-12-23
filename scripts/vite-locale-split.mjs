// Splits src/ui/locales/en.json so the first page load carries only core's
// strings. Each built-in feature's part (features.<id>) loads with it.
//
//   virtual:termix-en             core strings, without "features" and PARTS
//   virtual:termix-en-features    { <id>: () => import(<that feature's strings>) }
//   virtual:termix-en-part/<key>  a core part only a screen that loads later
//                                 needs, added by src/ui/i18n/parts
import fs from "node:fs";
import path from "node:path";

const CORE = "virtual:termix-en";
const FEATURES = "virtual:termix-en-features";
const ONE = "virtual:termix-en-feature/";
const PART = "virtual:termix-en-part/";
const PARTS = [
  "appLock",
  "bulkEditForm",
  "connectRequest",
  "connectionDetails",
  "credentialChecks",
  "editConflict",
  "hostLinkDialog",
  "knownHosts",
  "serverBackup",
  "smartFolderForm",
  "themeEditor",
  "trash",
];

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
        for (const key of PARTS) delete core[key];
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
        const part = en[name.slice(PART.length)] ?? {};
        return `export default ${JSON.stringify(part)};`;
      }
      const key = name.slice(ONE.length);
      return `export default ${JSON.stringify(en.features?.[key] ?? {})};`;
    },
  };
}
