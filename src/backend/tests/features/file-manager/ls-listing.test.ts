import { describe, expect, it } from "vitest";
import { parseLsListing } from "../../../features/file-manager/ls-listing.js";

const self = "drwxr-xr-x 2 root root 40 Nov 19 10:00 .\n";

describe("parseLsListing", () => {
  it("reads files, folders and links", () => {
    const files = parseLsListing(
      `total 8\n${self}drwxr-xr-x   3 bob  staff  96 Jan  1  2023 docs\n-rwxr-xr-x. 1 bob staff 12 Nov 19 10:00 run.sh\nlrwxrwxrwx 1 bob staff 4 Nov 19 10:00 a -> b -> c\n`,
      "/srv",
    )!;
    expect(files.map((f) => [f.name, f.type, f.size, f.path])).toEqual([
      ["docs", "directory", undefined, "/srv/docs"],
      ["run.sh", "file", 12, "/srv/run.sh"],
      ["a", "link", 4, "/srv/a"],
    ]);
    expect(files[0].modified).toBe("Jan 1 2023");
    expect(files[1].executable).toBe(true);
    expect(files[2].linkTarget).toBe("b -> c");
  });

  it("keeps every space in a name", () => {
    const [file] = parseLsListing(
      `${self}-rw-r--r-- 1 bob staff 1 Nov 19 10:00  two  spaces \n`,
      "/",
    )!;
    expect(file.name).toBe(" two  spaces ");
    expect(file.path).toBe("/ two  spaces ");
  });

  it("reads device files, which have numbers instead of a size", () => {
    const [disk] = parseLsListing(
      `${self}brw-rw---- 1 root disk 8, 0 Nov 19 10:00 sda\n`,
      "/dev",
    )!;
    expect(disk).toMatchObject({ name: "sda", size: undefined });
  });

  it("tells an empty folder from text that is no listing", () => {
    expect(parseLsListing(`total 0\n${self}`, "/x")).toEqual([]);
    expect(parseLsListing("Welcome\n", "/x")).toBeNull();
  });
});
