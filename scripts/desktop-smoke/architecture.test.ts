import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { checkBinary } from "./architecture.mjs";

it("rejects an x64 ELF addon in an arm64 package", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-arch-"));
  try {
    const file = path.join(dir, "sharp.node");
    const header = Buffer.alloc(64);
    Buffer.from("7f454c46020101", "hex").copy(header);
    header.writeUInt16LE(62, 18);
    fs.writeFileSync(file, header);
    expect(() => checkBinary(file, "arm64")).toThrow(
      "expected arm64, found x64",
    );
    expect(() => checkBinary(file, "x64")).not.toThrow();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("reads a PE machine field at the offset in the DOS header", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-pe-"));
  try {
    const addon = path.join(dir, "binding.node");
    const pe = Buffer.alloc(512);
    pe.write("MZ");
    pe.writeUInt32LE(256, 60);
    pe.writeUInt32LE(0x4550, 256);
    pe.writeUInt16LE(0xaa64, 260);
    fs.writeFileSync(addon, pe);
    expect(() => checkBinary(addon, "arm64")).not.toThrow();
    expect(() => checkBinary(addon, "x64")).toThrow(
      "expected x64, found arm64",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("recognizes both slices of a universal Mach-O file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-macho-"));
  try {
    const addon = path.join(dir, "binding.node");
    const fat = Buffer.alloc(48);
    fat.writeUInt32BE(0xcafebabe, 0);
    fat.writeUInt32BE(2, 4);
    fat.writeUInt32BE(0x01000007, 8);
    fat.writeUInt32BE(0x0100000c, 28);
    fs.writeFileSync(addon, fat);
    for (const arch of ["arm64", "x64"])
      expect(() => checkBinary(addon, arch)).not.toThrow();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
