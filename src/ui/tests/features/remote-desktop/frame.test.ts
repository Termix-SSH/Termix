import { describe, expect, it } from "vitest";
import { checkFrameApp } from "../../../../backend/plugins/sdk/testing";
import * as plugin from "@/features/remote-desktop/index";
import { manifest as manifest } from "../../../../backend/features/remote-desktop/manifest.js";

describe("sandboxed frame", () => {
  it("registers nothing the shell can't take from a frame", async () => {
    const { problems, registrations } = await checkFrameApp(plugin, {
      manifest: manifest as unknown as Record<string, unknown>,
    });
    expect(problems).toEqual([]);
    expect(registrations.length).toBeGreaterThan(0);
  });
});
