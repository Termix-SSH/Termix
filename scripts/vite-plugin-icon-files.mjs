/**
 * lucide-react's loader map makes each of its 2,000 icons a file of its own.
 * Plugins name their icons, so all of them ship, but the image then holds
 * thousands of tiny files. This puts them in one file per first letter.
 */
const MAP = /lucide-react[\\/]dist[\\/]esm[\\/]dynamicIconImports\.mjs$/;
const LOADER = /^\s*"([\w-]+)": \(\) => import\('\.\/icons\/([\w-]+)\.mjs'\)/gm;
const PREFIX = "virtual:termix-plugin-icons/";

/** Letter to the icon files that start with it, from the loader map's code. */
export function iconsByLetter(code) {
  const letters = new Map();
  for (const [, , file] of code.matchAll(LOADER)) {
    if (!letters.has(file[0])) letters.set(file[0], new Set());
    letters.get(file[0]).add(file);
  }
  return letters;
}

/** The loader map again, asking for the letter's file instead. */
export function groupedLoaders(code) {
  const lines = [...code.matchAll(LOADER)].map(
    ([, name, file]) =>
      `  ${JSON.stringify(name)}: () => import("${PREFIX}${file[0]}").then((m) => ({ default: m[${JSON.stringify(file)}] })),`,
  );
  return `export default {\n${lines.join("\n")}\n};\n`;
}

export function pluginIconFiles() {
  let letters = new Map();
  return {
    name: "termix-plugin-icon-files",
    apply: "build",
    resolveId(id) {
      return id.startsWith(PREFIX) ? `\0${id}` : null;
    },
    load(id) {
      if (!id.startsWith(`\0${PREFIX}`)) return null;
      return [...letters.get(id.slice(PREFIX.length + 1))]
        .map(
          (file) =>
            `export { default as ${JSON.stringify(file)} } from "lucide-react/dist/esm/icons/${file}.mjs";`,
        )
        .join("\n");
    },
    transform(code, id) {
      if (!MAP.test(id)) return null;
      letters = iconsByLetter(code);
      return { code: groupedLoaders(code), map: null };
    },
  };
}
