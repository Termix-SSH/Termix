// Splits src/ui/locales/en.json so the first page load carries only core's
// strings. Each built-in feature's part (features.<id>) loads with it.
//
//   virtual:termix-en             core strings, without "features"
//   virtual:termix-en-features    { <id>: () => import(<that feature's strings>) }
import fs from "node:fs";
import path from "node:path";

const CORE = "virtual:termix-en";
const FEATURES = "virtual:termix-en-features";
const ONE = "virtual:termix-en-feature/";

export function localeSplit(root = process.cwd()) {
  const file = path.join(root, "src/ui/locales/en.json");
  const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
  return {
    name: "termix-locale-split",
    resolveId(id) {
      if (id === CORE || id === FEATURES || id.startsWith(ONE))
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
      const key = name.slice(ONE.length);
      return `export default ${JSON.stringify(en.features?.[key] ?? {})};`;
    },
  };
}
