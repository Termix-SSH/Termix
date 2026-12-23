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
    fs.writeFileSync(path.join(userData, "settings.json"), "not json");
    expect(createSettingsFile(userData).write("a", 1).success).toBe(false);
  });
});
