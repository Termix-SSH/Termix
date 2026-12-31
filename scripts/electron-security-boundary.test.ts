import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { electronSources } from "../src/backend/tests/electron/fake-electron";

const main = electronSources();
const preload = readFileSync("electron/preload.js", "utf8");

describe("Electron security boundary", () => {
  it("does not expose an unrestricted IPC invoke primitive", () => {
    expect(preload).toContain("invoke: invokeAllowed");
    expect(preload).not.toContain(
      "invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args)",
    );
  });

  it("never hands the linked server's session to the renderer over IPC", () => {
    // The embedded backend owns the link; the renderer asks it, with its
    // own local session, rather than main.
    for (const channel of [
      "get-remote-sync-jwt",
      "save-remote-sync-jwt",
      "notify-local-login",
    ]) {
      expect(main).not.toContain(`"${channel}"`);
      expect(preload).not.toContain(`"${channel}"`);
    }
  });

  it("never hands the session cookie to the renderer over IPC", () => {
    for (const channel of ["get-session-cookie", "wait-session-cookie"]) {
      expect(main).not.toContain(`"${channel}"`);
      expect(preload).not.toContain(`"${channel}"`);
    }
  });

  it("keeps local files, the local terminal and the external editor out of Electron", () => {
    for (const channel of [
      "open-external-editor",
      "close-external-editor",
      "local-terminal-start",
      "local-fs:",
      "local-transfer:",
      "list-local-directory",
    ]) {
      expect(main).not.toContain(channel);
      expect(preload).not.toContain(channel);
    }
  });
});
