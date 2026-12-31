import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const { fileArchitectures, foreign } = createRequire(import.meta.url)(
  "../binary-arch.cjs",
);

export function checkBinary(file, arch) {
  const found = fileArchitectures(file);
  if (!found.includes(arch))
    throw Error(
      `${file}: expected ${arch}, found ${found.join(",") || "unknown"}`,
    );
}

export function scan(root, arch, platform = process.platform) {
  const errors = [];
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (
        entry.isFile() &&
        (/\.node$/i.test(entry.name) ||
          /vips.*(?:\.so(?:\.[\d.]+)?|\.dll|\.dylib)$/i.test(entry.name) ||
          /^(node|termix-plugin-jail)(\.exe)?$/.test(entry.name)) &&
        !foreign(file, platform, arch)
      ) {
        files.push(file);
        try {
          checkBinary(file, arch);
        } catch (error) {
          errors.push(error.message);
        }
      }
    }
  }
  walk(root);
  if (process.platform !== "win32" && files.length)
    console.log(execFileSync("file", files, { encoding: "utf8" }));
  const sharp = new RegExp(`sharp-${platform}(musl)?-${arch}[\\\\/].*\\.node$`);
  for (const required of [sharp, /better.sqlite3.*\.node$/i]) {
    if (!files.some((f) => required.test(f)))
      errors.push("Missing " + required);
  }
  if (errors.length) throw Error(errors.join("\n"));
}
