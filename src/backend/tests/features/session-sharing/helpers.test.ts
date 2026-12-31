import { describe, expect, it, vi } from "vitest";
import {
  expiryFrom,
  normalizePublicUrl,
} from "../../../features/session-sharing/routes.js";
import {
  checkPassword,
  hashPassword,
  hashToken,
  isHashedToken,
  newToken,
} from "../../../features/session-sharing/secrets.js";

vi.mock("../../../database/repositories/factory.js", () => ({}));
vi.mock("../../../audit/audit-logger.js", () => ({}));
vi.mock("../../../plugins/service-registry.js", () => ({}));

describe("tokens and passwords", () => {
  it("makes long tokens that never repeat", () => {
    const tokens = new Set(Array.from({ length: 100 }, newToken));
    expect(tokens.size).toBe(100);
    for (const token of tokens) expect(token).toHaveLength(43);
    expect(isHashedToken(hashToken("a"))).toBe(true);
    expect(isHashedToken("a")).toBe(false);
  });

  it("checks a password against its salted hash", async () => {
    const stored = await hashPassword("open sesame");
    expect(await hashPassword("open sesame")).not.toBe(stored);
    expect(await checkPassword("open sesame", stored)).toBe(true);
    expect(await checkPassword("Open sesame", stored)).toBe(false);
    for (const broken of ["", "scrypt::", "scrypt:aa:bb", "plain:aa:bb"]) {
      expect(await checkPassword("", broken)).toBe(false);
    }
  });
});

describe("expiry and address", () => {
  it("keeps a share between 15 minutes and 30 days", () => {
    const at = (hours: unknown) => expiryFrom(hours, 0);
    expect(at(undefined)).toBe("1970-01-01T01:00:00.000Z");
    expect(at(0)).toBe("1970-01-01T00:15:00.000Z");
    expect(at(-5)).toBe("1970-01-01T00:15:00.000Z");
    expect(at(1e9)).toBe("1970-01-31T00:00:00.000Z");
    expect(at("1")).toBeNull();
    expect(at(NaN)).toBeNull();
  });

  it("takes only web addresses", () => {
    expect(normalizePublicUrl(" https://a.example/t?x#y ")).toBe(
      "https://a.example/t",
    );
    for (const bad of ["", 5, "a.example", "ftp://a.example"]) {
      expect(normalizePublicUrl(bad)).toBeNull();
    }
  });
});
