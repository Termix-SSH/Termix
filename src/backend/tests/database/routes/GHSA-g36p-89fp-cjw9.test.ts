/**
 * Host reads never carry SOCKS proxy chain passwords, for the owner or anyone
 * the host is shared with, and saving a chain without them keeps the stored
 * ones.
 */

import { describe, expect, it } from "vitest";
import {
  keepProxyChainPasswords,
  sanitizeHostForRecipient,
  stripSensitiveFields,
} from "../../../database/routes/host-normalizers.js";

const chain = [
  { host: "proxy1", port: 1080, username: "a", password: "hop-one-secret" },
  { host: "proxy2", port: 1081, password: "hop-two-secret" },
];

describe("GHSA-g36p-89fp-cjw9", () => {
  it("strips chain passwords from host reads", () => {
    for (const value of [chain, JSON.stringify(chain)]) {
      const host = { id: 1, socks5ProxyChain: value };
      for (const read of [
        stripSensitiveFields(host),
        sanitizeHostForRecipient(host, "view"),
        sanitizeHostForRecipient(host, "edit"),
      ]) {
        expect(JSON.stringify(read)).not.toContain("secret");
        expect(JSON.stringify(read)).toContain("proxy2");
      }
    }
  });

  it("keeps stored passwords when a saved hop has none", () => {
    const saved = keepProxyChainPasswords(
      JSON.stringify([
        { host: "proxy1", port: 1080, username: "a" },
        { host: "proxy3", port: 1082, password: "new" },
      ]),
      JSON.stringify(chain),
    );
    expect(JSON.parse(saved!)).toEqual([
      { host: "proxy1", port: 1080, username: "a", password: "hop-one-secret" },
      { host: "proxy3", port: 1082, password: "new" },
    ]);
  });
});
