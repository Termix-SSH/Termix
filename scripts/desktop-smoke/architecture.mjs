import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const elf = { 62: "x64", 183: "arm64" };
const pe = { 0x8664: "x64", 0xaa64: "arm64" };
const mach = { 0x01000007: "x64", 0x0100000c: "arm64" };

function architectures(b) {
  if (b.toString("hex", 0, 4) === "7f454c46") return [elf[b.readUInt16LE(18)]];
  if (b.toString("ascii", 0, 2) === "MZ") {
    const offset = b.readUInt32LE(60);
    if (b.readUInt32LE(offset) === 0x4550)
      return [pe[b.readUInt16LE(offset + 4)]];
  }
  if (b.readUInt32LE(0) === 0xfeedfacf) return [mach[b.readUInt32LE(4)]];
  const magic = b.readUInt32BE(0);
  if ([0xcafebabe, 0xcafebabf].includes(magic)) {
    const n = b.readUInt32BE(4);
    if (n > 32) throw Error("Invalid Mach-O slice count");
    return Array.from(
      { length: n },
      (_, i) => mach[b.readUInt32BE(8 + i * (magic === 0xcafebabe ? 20 : 32))],
    );
  }
  return [];
}

export function checkBinary(file, arch) {
  const fd = fs.openSync(file, "r");
  try {
    const header = Buffer.alloc(65536);
    const count = fs.readSync(fd, header);
    const found = architectures(header.subarray(0, count));
    if (!found.includes(arch))
      throw Error(
        `${file}: expected ${arch}, found ${found.join(",") || "unknown"}`,
      );
  } finally {
    fs.closeSync(fd);
  }
}

export function scan(root, arch) {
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
          /^(node|termix-plugin-jail)(\.exe)?$/.test(entry.name))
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
  for (const required of [/sharp.*\.node$/i, /better_sqlite3\.node$/i]) {
    if (!files.some((f) => required.test(f)))
      errors.push("Missing " + required);
  }
  if (errors.length) throw Error(errors.join("\n"));
}
