/**
 * The one password module: new hashes are argon2id, bcrypt hashes from 26.12
 * still check, and a flood of logins queues instead of using up the memory.
 */
import bcrypt from "bcryptjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  answerIfBusy,
  hashPassword,
  needsRehash,
  PasswordBusyError,
  setNativeArgon2ForTests,
  verifyPassword,
} from "../../auth/passwords.js";

afterEach(() => setNativeArgon2ForTests(true));

describe("hashPassword", () => {
  it("writes argon2id with a salt of its own", async () => {
    const one = await hashPassword("correct horse");
    const two = await hashPassword("correct horse");
    expect(one).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(one).not.toBe(two);
    expect(needsRehash(one)).toBe(false);
    expect(await verifyPassword("correct horse", one)).toBe(true);
    expect(await verifyPassword("correct horsf", one)).toBe(false);
  });

  it("gives the same answers without argon2 in node", async () => {
    const native = await hashPassword("pässwörd");
    setNativeArgon2ForTests(false);
    const fallback = await hashPassword("pässwörd");
    expect(await verifyPassword("pässwörd", native)).toBe(true);
    expect(await verifyPassword("nope", native)).toBe(false);
    setNativeArgon2ForTests(true);
    expect(await verifyPassword("pässwörd", fallback)).toBe(true);
  });
});

describe("verifyPassword", () => {
  it("still checks bcrypt hashes and asks for a new one", async () => {
    const old = await bcrypt.hash("test123", 10);
    expect(await verifyPassword("test123", old)).toBe(true);
    expect(await verifyPassword("test124", old)).toBe(false);
    expect(needsRehash(old)).toBe(true);
  });

  it("asks for a new hash when the settings changed", async () => {
    expect(
      needsRehash(`$argon2id$v=19$m=4096,t=2,p=1$${"A".repeat(22)}$AAAA`),
    ).toBe(true);
  });

  it.each([null, undefined, "", "   ", "not a hash", "$2a$broken"])(
    "says no to a stored value of %j",
    async (stored) => {
      expect(await verifyPassword("anything", stored)).toBe(false);
      expect(await verifyPassword("", stored)).toBe(false);
    },
  );
});

describe("a flood of logins", () => {
  it("queues some, refuses the rest and recovers", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 130 }, () => verifyPassword("x", null)),
    );
    const refused = results.filter((r) => r.status === "rejected");
    expect(refused).toHaveLength(28);
    expect((refused[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      PasswordBusyError,
    );
    expect(await verifyPassword("x", null)).toBe(false);
  }, 30_000);

  it("answers 503 for a full queue only", () => {
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const res = { status } as never;
    expect(answerIfBusy(res, new Error("other"))).toBe(false);
    expect(status).not.toHaveBeenCalled();
    expect(answerIfBusy(res, new PasswordBusyError())).toBe(true);
    expect(status).toHaveBeenCalledWith(503);
  });
});
