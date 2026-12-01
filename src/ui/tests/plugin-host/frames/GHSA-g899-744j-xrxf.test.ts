/**
 * A plugin page reaches the user's hosts, credentials, sessions and keys
 * through the shell only when its plugin declares the matching capability.
 */

import { describe, expect, it } from "vitest";
import { checkCoreRequest } from "@/plugin-host/frames/frame-policy";

const gated: Array<[string, string, string]> = [
  ["GET", "/host/db/host", "hosts:read"],
  ["GET", "/host/folders", "hosts:read"],
  ["GET", "/credentials", "credentials:read"],
  ["GET", "/users/sessions", "users:read"],
  ["GET", "/users/api-keys/mine", "users:read"],
  ["GET", "/users/admin-holds", "users:read"],
];

describe("GHSA-g899-744j-xrxf", () => {
  it.each(gated)("refuses %s %s without the capability", (method, path) => {
    expect(checkCoreRequest("nosy", method, path, [], ["kv:own"]).ok).toBe(
      false,
    );
  });

  it.each(gated)("allows %s %s with %s", (method, path, capability) => {
    expect(checkCoreRequest("nosy", method, path, [], [capability]).ok).toBe(
      true,
    );
  });
});
