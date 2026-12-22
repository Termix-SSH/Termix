import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { readToken, signToken, verifyToken } from "../../utils/jwt.js";
import { jwt } from "../fixtures/legacy-jwt.js";

const secret = "legacy-secret-".padEnd(64, "x");

// Made by jsonwebtoken 9.0.3 with the secret above.
const FROM_JSONWEBTOKEN =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiJ1c2VyLTEiLCJzZXNzaW9uSWQiOiJsZWdhY3ktc2Vzc2lvbiIsImlhdCI6MTc2NjAwMDAwMCwiZXhwIjozMTcxMjYwMDAwMDB9.R54PIyLXKVzIB1DM3tlnj5suYklKGbqg_7DrbaNUZwU";
const EXPIRED_FROM_JSONWEBTOKEN =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiJ1c2VyLTEiLCJzZXNzaW9uSWQiOiJsZWdhY3ktc2Vzc2lvbiIsImlhdCI6MTc2NjAwMDAwMCwiZXhwIjoxNzY2MDAzNjAwfQ.TV_kbpIj2OgYgxmXKsTxn5-s9tNCG-lilYoo6RQwBqU";

const unsigned = (header: object, claims: object) =>
  [header, claims]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .join(".");

describe("session tokens", () => {
  it("accepts a token jsonwebtoken signed before the update", async () => {
    expect(await verifyToken(FROM_JSONWEBTOKEN, secret)).toEqual({
      userId: "user-1",
      sessionId: "legacy-session",
      iat: 1766000000,
      exp: 317126000000,
    });
  });

  it("refuses an old token past its end", async () => {
    await expect(
      verifyToken(EXPIRED_FROM_JSONWEBTOKEN, secret),
    ).rejects.toThrow(/exp/);
  });

  it("writes byte for byte what older versions wrote", async () => {
    vi.useFakeTimers({ now: 1766000000_000, toFake: ["Date"] });
    try {
      const claims = { userId: "user-1", sessionId: "s1" };
      const token = await signToken(claims, secret, { expiresInSeconds: 3600 });
      expect(token).toBe(jwt.sign(claims, secret, { expiresIn: "1h" }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("sets the id and expiry it was given", async () => {
    const token = await signToken({ userId: "u" }, secret, {
      expiresInSeconds: 60,
      id: "one",
    });
    const claims = readToken<{ jti: string; iat: number; exp: number }>(token);
    expect(claims.jti).toBe("one");
    expect(claims.exp - claims.iat).toBe(60);
  });

  it("refuses another secret, also right after the right one", async () => {
    await verifyToken(FROM_JSONWEBTOKEN, secret);
    await expect(
      verifyToken(FROM_JSONWEBTOKEN, "y".repeat(64)),
    ).rejects.toThrow();
    await expect(verifyToken(FROM_JSONWEBTOKEN, secret)).resolves.toBeTruthy();
  });

  it("refuses unsigned tokens and other algorithms", async () => {
    const claims = { userId: "admin", exp: 4102444800 };
    await expect(
      verifyToken(`${unsigned({ alg: "none" }, claims)}.`, secret),
    ).rejects.toThrow();
    const body = unsigned({ alg: "HS512", typ: "JWT" }, claims);
    const signature = createHmac("sha512", secret)
      .update(body)
      .digest("base64url");
    await expect(verifyToken(`${body}.${signature}`, secret)).rejects.toThrow();
  });

  it.each(["", "a", "a.b.c", `${FROM_JSONWEBTOKEN}x`])(
    "refuses the broken token %j",
    async (token) => {
      await expect(verifyToken(token, secret)).rejects.toThrow();
    },
  );
});
