import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { electronSources } from "./fake-electron";

const config = JSON.parse(fs.readFileSync("electron-builder.json", "utf8"));

describe("Electron fuses", () => {
  it("are all set to the locked down value", () => {
    expect(config.electronFuses).toEqual({
      runAsNode: false,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      loadBrowserProcessSpecificV8Snapshot: false,
      grantFileProtocolExtraPrivileges: false,
      resetAdHocDarwinSignature: true,
    });
  });

  it("start the backend without the runAsNode fuse", () => {
    const services = fs.readFileSync("electron/local-services.cjs", "utf8");
    expect(services).toContain("utilityProcess.fork(");
    expect(services).not.toMatch(/require\("child_process"\)/);
    expect(electronSources()).not.toContain("ELECTRON_RUN_AS_NODE");
  });
});
