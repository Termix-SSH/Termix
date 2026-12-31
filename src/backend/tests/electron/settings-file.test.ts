import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fakeElectron } from "./fake-electron";

const require = createRequire(import.meta.url);
const {
  createSettingsFile,
} = require("../../../../electron/settings-file.cjs");
const { IPC_ARGS } = require("../../../../electron/ipc-args.cjs");

const EDITOR = "fileManager.externalEditorPath";

describe("settings.json", () => {
  it("keeps settings between starts", () => {
    const dir = path.join(fakeElectron().userData, "new");
    const settings = createSettingsFile(dir);
    expect(settings.read("copyOnSelect")).toBeNull();
    expect(settings.read("toString")).toBeNull();
    expect(settings.write("copyOnSelect", "true")).toEqual({ success: true });
    settings.write("other", 1);
    expect(createSettingsFile(dir).read("copyOnSelect")).toBe("true");
  });

  it("saves an external editor only if it was chosen in a file dialog", () => {
    const { userData } = fakeElectron();
    const settings = createSettingsFile(userData);
    // The IPC guard checks the key before this ever runs.
    for (const key of [[EDITOR], null, {}, 42]) {
      expect(() => IPC_ARGS["set-setting"](key, "/unapproved")).toThrow();
    }
    expect(settings.write(EDITOR, "/unapproved/editor")).toEqual({
      success: false,
      error: "Choose the editor in the file dialog",
    });
    expect(fs.existsSync(path.join(userData, "settings.json"))).toBe(false);
    expect(settings.externalEditor()).toBeNull();

    settings.pickedPaths(["/chosen/editor"]);
    expect(settings.write(EDITOR, "/chosen/editor").success).toBe(true);
    expect(settings.externalEditor()).toBe("/chosen/editor");
    expect(settings.write(EDITOR, "").success).toBe(true);
    expect(settings.externalEditor()).toBeNull();
  });

  it("says when it could not save", () => {
    const { userData } = fakeElectron();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const notAFolder = path.join(userData, "file");
    fs.writeFileSync(notAFolder, "");
    expect(createSettingsFile(notAFolder).write("a", 1).success).toBe(false);
  });

  it.each(["", "not json", "null"])(
    "goes on after a damaged file: %j",
    (bad) => {
      const { userData } = fakeElectron();
      fs.writeFileSync(path.join(userData, "settings.json"), bad);
      const settings = createSettingsFile(userData);
      expect(settings.read("a")).toBeNull();
      expect(settings.externalEditor()).toBeNull();
      expect(settings.write("a", 1)).toEqual({ success: true });
      expect(createSettingsFile(userData).read("a")).toBe(1);
      // Nothing half written stays next to it.
      expect(
        fs.readdirSync(userData).filter((name) => name.endsWith(".tmp")),
      ).toEqual([]);
    },
  );
});
