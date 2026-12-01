/**
 * A session a plugin minted stays off the routes that mint lasting
 * credentials however the path is cased, since Express routes ignore case.
 */

import { describe, expect, it } from "vitest";
import {
  allowsPluginSession,
  sessionAccessRefusal,
} from "../../auth/session-access.js";

describe("GHSA-w948-r2qx-h79h", () => {
  it("refuses blocklisted routes in any case", () => {
    for (const path of [
      "/users/API-KEYS",
      "/Users/api-keys/abc",
      "/USERS/CHANGE-PASSWORD",
      "/users/Admin/u1/Second-Factors",
    ]) {
      expect(allowsPluginSession(path)).toBe(false);
      expect(
        sessionAccessRefusal({ pluginSession: true }, path, "POST")?.code,
      ).toBe("PLUGIN_SESSION_NOT_ALLOWED");
    }
  });

  it("still lets plugin sessions reach other routes", () => {
    expect(allowsPluginSession("/Host/db/host")).toBe(true);
  });
});
