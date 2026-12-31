import { describe, expect, it, vi } from "vitest";
import { flatShape, mergeEdits, type EditShape } from "@/edit-conflict/merge";
import { editConflictOf, saveMerged } from "@/edit-conflict/save";

type Value = { name: string; port: number; password: string };
const shape: EditShape<Value> = {
  ...flatShape<Value>(["name", "port", "password"]),
  hiddenPart: (field) => (field === "password" ? "password" : null),
};
const base: Value = { name: "web", port: 22, password: "saved" };

const refusal = (
  changed: string[],
  current: Partial<Value>,
  version = "v2",
) => ({
  response: {
    status: 409,
    data: {
      code: "EDIT_CONFLICT",
      changed,
      current: { ...base, ...current, editVersion: version },
    },
  },
});
const read = (current: Record<string, unknown>) => {
  const { editVersion: version, ...value } = current;
  return { value: value as unknown as Value, version };
};

describe("merging two edits", () => {
  it("keeps both when they touch different fields", () => {
    expect(
      mergeEdits(
        shape,
        base,
        { ...base, name: "mine" },
        { ...base, port: 2222 },
      ),
    ).toEqual({
      value: { ...base, name: "mine", port: 2222 },
      taken: ["port"],
      conflicts: [],
    });
  });

  it("asks about a field both changed, unless they agree", () => {
    const mine = { ...base, name: "mine", port: 2222 };
    const theirs = { ...base, name: "theirs", port: 2222 };
    expect(mergeEdits(shape, base, mine, theirs)).toEqual({
      value: mine,
      taken: [],
      conflicts: ["name"],
    });
  });

  it("knows a secret changed from its name alone", () => {
    const typed = { ...base, password: "new" };
    expect(mergeEdits(shape, base, base, base, ["password"]).taken).toEqual([
      "password",
    ]);
    expect(
      mergeEdits(shape, base, typed, base, ["password"]).conflicts,
    ).toEqual(["password"]);
    expect(mergeEdits(shape, base, typed, base, ["name"]).conflicts).toEqual(
      [],
    );
  });
});

describe("saving with a merge", () => {
  const run = (send: ReturnType<typeof vi.fn>, ask = vi.fn()) =>
    saveMerged<Value, string>({
      shape,
      base,
      mine: { ...base, name: "mine" },
      version: "v1",
      send: send as never,
      read,
      ask,
    });

  it("saves once when nobody else did", async () => {
    const send = vi.fn(async () => "ok");
    expect(await run(send)).toMatchObject({ saved: "ok", taken: [] });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      { ...base, name: "mine" },
      "v1",
    );
  });

  it("merges other fields without a question and says which", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(refusal(["port"], { port: 2222 }))
      .mockResolvedValueOnce("ok");
    const ask = vi.fn();
    expect(await run(send, ask)).toEqual({
      saved: "ok",
      value: { ...base, name: "mine", port: 2222 },
      taken: ["port"],
    });
    expect(ask).not.toHaveBeenCalled();
    expect(send.mock.calls[1][1]).toBe("v2");
  });

  it("saves what was picked, also when a third save comes in between", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(refusal(["name"], { name: "theirs" }))
      .mockRejectedValueOnce(
        refusal(["port"], { name: "theirs", port: 2222 }, "v3"),
      )
      .mockResolvedValueOnce("ok");
    const keep = vi.fn(async () => []);
    expect((await run(send, keep))?.value).toEqual({
      ...base,
      name: "mine",
      port: 2222,
    });
    expect(keep).toHaveBeenCalledTimes(1);

    send
      .mockRejectedValueOnce(refusal(["name"], { name: "theirs" }))
      .mockResolvedValueOnce("ok");
    const take = vi.fn(async () => ["name"]);
    expect((await run(send, take))?.value.name).toBe("theirs");
  });

  it("saves nothing when the question is cancelled", async () => {
    const send = vi.fn().mockRejectedValue(refusal(["name"], { name: "b" }));
    expect(
      await run(
        send,
        vi.fn(async () => null),
      ),
    ).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("passes other errors on, and gives up on a record that never rests", async () => {
    const other = new Error("offline");
    await expect(run(vi.fn().mockRejectedValue(other))).rejects.toBe(other);
    expect(editConflictOf({ response: { data: { code: "CONFLICT" } } })).toBe(
      null,
    );
    let port = 1;
    const busy = vi.fn(async () => {
      throw refusal(["port"], { port: port++ });
    });
    await expect(run(busy)).rejects.toMatchObject({ response: {} });
    expect(busy.mock.calls.length).toBeLessThan(20);
  });
});
