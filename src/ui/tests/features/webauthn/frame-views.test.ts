import { describe, expect, it } from "vitest";
import { checkFrameViews } from "../../../../backend/plugins/sdk/testing";
import * as plugin from "@/features/webauthn/index";
import { manifest } from "../../../../backend/features/webauthn/manifest";

describe("sandboxed frame views", () => {
  it("asks core only for what a frame may reach", async () => {
    const { refused } = await checkFrameViews(plugin, {
      manifest: manifest as unknown as Record<string, unknown>,
    });
    expect(refused).toEqual([]);
  });
});
