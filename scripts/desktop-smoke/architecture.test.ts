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
