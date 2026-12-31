const fs = require("node:fs");

const elf = { 62: "x64", 183: "arm64" };
const pe = { 0x8664: "x64", 0xaa64: "arm64" };
const mach = { 0x01000007: "x64", 0x0100000c: "arm64" };

/** CPU names in an ELF, PE or Mach-O header (several for a universal file). */
function architectures(b) {
  if (b.length < 8) return [];
  if (b.toString("hex", 0, 4) === "7f454c46" && b.length >= 20)
    return [elf[b.readUInt16LE(18)]];
  if (b.toString("ascii", 0, 2) === "MZ" && b.length >= 64) {
    const offset = b.readUInt32LE(60);
    if (offset + 6 <= b.length && b.readUInt32LE(offset) === 0x4550)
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

function fileArchitectures(file) {
  const fd = fs.openSync(file, "r");
  try {
    const header = Buffer.alloc(65536);
    const count = fs.readSync(fd, header);
    return architectures(header.subarray(0, count)).filter(Boolean);
  } finally {
    fs.closeSync(fd);
  }
}

const PLATFORMED =
  /-(linux|linuxmusl|darwin|win32|android|freebsd)-(x64|arm64|arm|armv7|ia32|s390x|ppc64|riscv64|loong64)$/;

/** Files Node never loads on this platform and arch, like another OS's sharp or prebuild. */
function foreign(file, platform, arch) {
  const parts = file.split(/[\\/]/);
  return parts.some((part, i) => {
    if (parts[i - 1] === "prebuilds") {
      const [os, cpus = ""] = part.replace(/\.node$/, "").split("-");
      return os !== platform || !cpus.split("+").includes(arch);
    }
    const owner = parts[i - 1] ?? "";
    if (owner !== "node_modules" && !owner.startsWith("@")) return false;
    const match = PLATFORMED.exec(part);
    return (
      !!match &&
      (match[1].replace("musl", "") !== platform || match[2] !== arch)
    );
  });
}

module.exports = { architectures, fileArchitectures, foreign };
