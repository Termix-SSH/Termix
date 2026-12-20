import { beforeEach, describe, expect, it } from "vitest";
import {
  carryOverLayoutStorage,
  openFoldersFromOriginal,
} from "@/features/classic-layout/retired-layout-storage";

const read = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null");

describe("retired layout storage", () => {
  beforeEach(() => localStorage.clear());

  it("opens the folders the Host layout had open and keeps its width", () => {
    localStorage.setItem(
      "host-layout.expanded",
      JSON.stringify(["folder:Prod", "host:4", "folder:Prod / Web"]),
    );
    localStorage.setItem("host-layout.treeWidth", "360");
    carryOverLayoutStorage();
    expect(read("hostOpenFolders")).toEqual(["Prod", "Prod / Web"]);
    expect(localStorage.getItem("termix_sidebarWidth")).toBe("360");
    expect(localStorage.getItem("host-layout.expanded")).not.toBeNull();
  });

  it("never overwrites what the shell already saved, and runs once", () => {
    localStorage.setItem("hostOpenFolders", JSON.stringify(["Lab"]));
    localStorage.setItem("termix_sidebarWidth", "300");
    localStorage.setItem("host-layout.expanded", JSON.stringify(["folder:A"]));
    localStorage.setItem("host-layout.treeWidth", "400");
    carryOverLayoutStorage();
    expect(read("hostOpenFolders")).toEqual(["Lab"]);
    expect(localStorage.getItem("termix_sidebarWidth")).toBe("300");

    localStorage.removeItem("hostOpenFolders");
    carryOverLayoutStorage();
    expect(localStorage.getItem("hostOpenFolders")).toBeNull();
  });

  it("opens every folder the Original layout had not closed", () => {
    localStorage.setItem(
      "original-layout.collapsedFolders",
      JSON.stringify(["Old", 5]),
    );
    carryOverLayoutStorage();
    expect(localStorage.getItem("hostOpenFolders")).toBeNull();
    expect(openFoldersFromOriginal([])).toBeNull();

    const open = openFoldersFromOriginal(["New", "Old", "Prod"]);
    expect([...(open ?? [])]).toEqual(["New", "Prod"]);
    expect(read("hostOpenFolders")).toEqual(["New", "Prod"]);
    expect(openFoldersFromOriginal(["New"])).toBeNull();
  });

  it("ignores garbled values", () => {
    localStorage.setItem("host-layout.expanded", "{bad");
    localStorage.setItem("host-layout.treeWidth", "wide");
    carryOverLayoutStorage();
    expect(localStorage.getItem("hostOpenFolders")).toBeNull();
    expect(localStorage.getItem("termix_sidebarWidth")).toBeNull();
  });
});
