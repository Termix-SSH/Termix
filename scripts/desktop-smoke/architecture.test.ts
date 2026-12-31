import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { foreign } from "../binary-arch.cjs";
import { checkBinary, scan } from "./architecture.mjs";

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

function elfHeader(machine: number): Buffer {
  const header = Buffer.alloc(64);
  Buffer.from("7f454c46020101", "hex").copy(header);
  header.writeUInt16LE(machine, 18);
  return header;
}

function tree(files: Record<string, number>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "termix-scan-"));
  for (const [name, machine] of Object.entries(files)) {
    const file = path.join(root, "app.asar.unpacked", "node_modules", name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, elfHeader(machine));
  }
  return root;
}

const arm64Package = {
  "@img/sharp-linux-arm64/lib/sharp-linux-arm64.node": 183,
  "@img/sharp-linux-x64/lib/sharp-linux-x64.node": 62,
  "@img/sharp-libvips-linux-x64/lib/libvips-cpp.so.8.18.8": 62,
  "better-sqlite3/prebuilds/linux-arm64.node": 183,
  "better-sqlite3/prebuilds/linux-x64.node": 62,
  "better-sqlite3/prebuilds/linuxmusl-x64.node": 62,
  "@serialport/bindings-cpp/prebuilds/linux-x64/bindings.glibc.node": 62,
  "@serialport/bindings-cpp/prebuilds/linux-arm64/bindings.glibc.node": 183,
};

it("ignores packages and prebuilds made for another platform or arch", () => {
  const root = tree(arm64Package);
  try {
    expect(() => scan(root, "arm64", "linux")).not.toThrow();
    expect(
      foreign("/a/node_modules/@img/sharp-win32-arm64/x.dll", "win32", "x64"),
    ).toBe(true);
    expect(
      foreign(
        "/a/node_modules/@img/sharp-linuxmusl-x64/x.node",
        "linux",
        "x64",
      ),
    ).toBe(false);
    expect(
      foreign("/a/prebuilds/darwin-x64+arm64/x.node", "darwin", "arm64"),
    ).toBe(false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("fails on an x86_64 build folder inside an arm64 package", () => {
  const root = tree({
    ...arm64Package,
    "@serialport/bindings-cpp/build/Release/bindings.node": 62,
  });
  try {
    expect(() => scan(root, "arm64", "linux")).toThrow(
      /bindings-cpp.build.Release.bindings\.node: expected arm64, found x64/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("fails when only another arch's sharp binding ships", () => {
  const root = tree({
    "@img/sharp-linux-x64/lib/sharp-linux-x64.node": 62,
    "better-sqlite3/build/Release/better_sqlite3.node": 183,
  });
  try {
    expect(() => scan(root, "arm64", "linux")).toThrow(/Missing .*sharp-linux/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
