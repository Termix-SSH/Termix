import { describe, expect, it } from "vitest";
import { checkFrameViews } from "../../../../backend/plugins/sdk/testing";
import * as plugin from "@/features/sso/index";
import { manifest } from "../../../../backend/features/sso/manifest.js";

describe("sandboxed frame views", () => {
  it("asks core only for what a frame may reach", async () => {
    const { refused } = await checkFrameViews(plugin, {
      manifest: manifest as unknown as Record<string, unknown>,
    });
    // The list shows LDAP directories too. Both are built in, never framed.
    expect(refused).toEqual(["GET /plugin-api/ldap/providers"]);
  });
});
