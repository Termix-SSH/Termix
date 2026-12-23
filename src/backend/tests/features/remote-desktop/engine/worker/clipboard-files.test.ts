import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  checkFiles,
  cleanPath,
  CLIPBOARD_FILE_LIMITS,
} from "../../../../../features/remote-desktop/engine/worker/clipboard-files.js";

const paths = (list: unknown) => {
  const checked = checkFiles(list);
  return "files" in checked ? checked.files.map((f) => f.path) : checked;
};

describe("names of copied files", () => {
  it("never leave the folder they are saved in", () => {
    expect(cleanPath("..\\..\\Windows\\a.txt")).toBe("Windows/a.txt");
    expect(cleanPath("/etc/passwd")).toBe("etc/passwd");
    expect(cleanPath("C:\\Users\\a.txt")).toBe("C_/Users/a.txt");
    expect(cleanPath("..")).toBeNull();
    expect(cleanPath("")).toBeNull();
    expect(cleanPath("a/../../b")).toBe("a/b");
  });

  it("are not a device, and hide nothing", () => {
    expect(cleanPath("con")).toBe("_con");
    expect(cleanPath("docs\\NUL.txt")).toBe("docs/_NUL.txt");
    expect(cleanPath("COM1.log")).toBe("_COM1.log");
    expect(cleanPath("console.log")).toBe("console.log");
    expect(cleanPath("a\u202etxt.exe")).toBe("a_txt.exe");
    expect(cleanPath("note.txt:stream")).toBe("note.txt_stream");
    expect(cleanPath("trailing. . ")).toBe("trailing");
  });

  it("are cut but keep their ending", () => {
    const long = cleanPath(`${"x".repeat(300)}.docx`);
    expect(long).toHaveLength(CLIPBOARD_FILE_LIMITS.name);
    expect(long).toMatch(/\.docx$/);
    expect(cleanPath(Array(17).fill("a").join("/"))).toBeNull();
    expect(cleanPath(Array(4).fill("y".repeat(100)).join("/"))).toBeNull();
  });

  it("stay safe whatever the other side sends", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 300 }), (name) => {
        const clean = cleanPath(name);
        if (clean === null) return;
        expect(clean.length).toBeLessThanOrEqual(CLIPBOARD_FILE_LIMITS.path);
        for (const part of clean.split("/")) {
          expect(part).not.toBe("");
          expect(part).not.toMatch(/^\.\.?$/);
           
          expect(part).not.toMatch(/[\\:\u0000-\u001f]/);
        }
      }),
    );
  });
});

describe("lists of copied files", () => {
  it("keep the place of each file and tell equal names apart", () => {
    const checked = checkFiles([
      { path: "..", size: 1 },
      { path: "a.txt", size: 5, modified: 1700000000000 },
      { path: "A.TXT", size: 6 },
      { path: "dir", size: 9, directory: true },
      { path: "dir\\b", size: "x" },
      null,
    ]);
    expect(checked).toEqual({
      files: [
        {
          index: 1,
          path: "a.txt",
          size: 5,
          modified: 1700000000000,
          directory: false,
        },
        { index: 2, path: "A (2).TXT", size: 6, modified: 0, directory: false },
        { index: 3, path: "dir", size: 0, modified: 0, directory: true },
        { index: 4, path: "dir/b", size: null, modified: 0, directory: false },
      ],
    });
  });

  it("have a limit on number and size", () => {
    const file = { path: "a", size: 1 };
    const { count, bytes } = CLIPBOARD_FILE_LIMITS;
    expect(paths(Array(count + 1).fill(file))).toEqual({ refused: "count" });
    expect(paths(Array(count).fill(file))).toHaveLength(count);
    expect(paths([{ path: "a", size: bytes }, file])).toEqual({
      refused: "size",
    });
    expect(paths("nope")).toEqual([]);
    expect(paths([])).toEqual([]);
  });
});
