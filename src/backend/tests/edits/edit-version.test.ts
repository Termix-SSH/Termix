import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../crypto/system-crypto.js", () => ({
  SystemCrypto: {
    getInstance: () => ({ getJWTSecret: async () => "secret" }),
  },
}));
vi.mock("../../database/repositories/factory.js", () => ({}));

const { changedFields, editVersionOf, withEditLock } =
  await import("../../edits/edit-version.js");

describe("an edit version", () => {
  let version: Record<string, string>;
  beforeEach(async () => {
    version = await editVersionOf("host:1", {
      id: 1,
      updatedAt: "2026-01-01",
      name: "web",
      password: "sealed",
      notes: null,
    });
  });

  it("covers what a form edits and gives no value away", () => {
    expect(Object.keys(version)).toEqual(["name", "password"]);
    expect(JSON.stringify(version)).not.toContain("sealed");
  });

  it("differs per record, so equal secrets do not show", async () => {
    const other = await editVersionOf("host:2", { password: "sealed" });
    expect(other.password).not.toBe(version.password);
  });

  it("names the fields that changed, came or went", async () => {
    const now = await editVersionOf("host:1", { name: "db", notes: "x" });
    expect(changedFields(version, now)).toEqual(["name", "notes", "password"]);
    expect(changedFields(version, { ...version })).toBeNull();
  });

  it("lets a client without a version save, not one with a broken one", () => {
    expect(changedFields(undefined, version)).toBeNull();
    expect(changedFields(null, version)).toBeNull();
    expect(changedFields("nonsense", version)).toEqual(["name", "password"]);
  });
});

describe("the edit lock", () => {
  it("runs saves of one record one after another, also after a failure", async () => {
    const steps: string[] = [];
    const save = (name: string, fail = false) =>
      withEditLock("host:1", async () => {
        steps.push(`${name} starts`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        steps.push(`${name} ends`);
        if (fail) throw new Error(name);
        return name;
      });
    const results = await Promise.allSettled([
      save("a"),
      save("b", true),
      save("c"),
    ]);
    expect(results.map((result) => result.status)).toEqual([
      "fulfilled",
      "rejected",
      "fulfilled",
    ]);
    expect(steps).toEqual([
      "a starts",
      "a ends",
      "b starts",
      "b ends",
      "c starts",
      "c ends",
    ]);
  });

  it("does not hold up other records", async () => {
    let release = () => {};
    const held = withEditLock(
      "host:1",
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    await expect(withEditLock("host:2", async () => "done")).resolves.toBe(
      "done",
    );
    release();
    await held;
  });
});
