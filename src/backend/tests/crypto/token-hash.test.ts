import { describe, expect, it } from "vitest";
import {
  hashToken,
  isTokenHash,
  matchesTokenHash,
} from "../../crypto/token-hash.js";

describe("token hashes", () => {
  it("match only their own token", () => {
    const stored = hashToken("tmx_abc");
    expect(isTokenHash(stored)).toBe(true);
    expect(matchesTokenHash("tmx_abc", stored)).toBe(true);
    expect(matchesTokenHash("tmx_abd", stored)).toBe(false);
  });

  it("never match an old bcrypt hash or a broken value", () => {
    expect(isTokenHash("$2a$10$abc")).toBe(false);
    expect(matchesTokenHash("tmx_abc", "$2a$10$abc")).toBe(false);
    expect(matchesTokenHash("tmx_abc", "sha256:")).toBe(false);
  });
});
