import { describe, expect, it } from "vitest";
import { parseManifest } from "../../../plugins/sdk/manifest.js";
import { manifest } from "../../../features/host-status/manifest.js";

describe("declared actions", () => {
  it("is a valid manifest", () => {
    expect(parseManifest(manifest).errors ?? []).toEqual([]);
  });

  it("needs edit for anything destructive", () => {
    for (const action of manifest.contributes?.operations?.actions ?? []) {
      if (action.risk === "destructive") {
        expect(["edit", "manage"]).toContain(action.hostAccess);
      }
    }
  });
});
