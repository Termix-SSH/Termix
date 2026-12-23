import { describe, it, expect } from "vitest";
import {
  importedHostUsername,
  notifyImportedHosts,
} from "../../../hosts/import/host-import.js";
import { pluginEvents, TOPICS } from "../../../plugins/events.js";

describe("importedHostUsername", () => {
  it("lets credential-backed SSH hosts inherit the credential username", () => {
    expect(importedHostUsername("ssh", "credential", "")).toBe("");
  });

  it("keeps requiring usernames for other SSH authentication modes", () => {
    expect(importedHostUsername("ssh", "password", "")).toBeNull();
    expect(importedHostUsername("ssh", "key", undefined)).toBeNull();
  });

  it("always returns a non-null database value for non-SSH hosts", () => {
    expect(importedHostUsername("rdp", "password", undefined)).toBe("");
  });

  it("preserves an explicitly configured host username", () => {
    expect(importedHostUsername("ssh", "credential", "guest-admin")).toBe(
      "guest-admin",
    );
  });
});

describe("notifyImportedHosts", () => {
  it("sends a host update for every imported host", () => {
    const seen: unknown[] = [];
    const off = pluginEvents.on(TOPICS.hostUpdated, (payload) => {
      seen.push(payload);
    });
    try {
      notifyImportedHosts("user-1", [4, 7], []);
    } finally {
      off();
    }
    expect(seen).toEqual([
      { hostId: 4, userId: "user-1" },
      { hostId: 7, userId: "user-1" },
    ]);
  });
});
