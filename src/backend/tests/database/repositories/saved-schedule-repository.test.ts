import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestSqliteDatabase } from "./test-support.js";
import { SavedScheduleRepository } from "../../../database/repositories/saved-schedule-repository.js";

const T1 = "2027-01-01T00:00:00.000Z";
const T2 = "2027-01-02T00:00:00.000Z";
const T3 = "2027-01-03T00:00:00.000Z";

describe("SavedScheduleRepository", () => {
  let adapter: TestSqliteDatabase;
  let repo: SavedScheduleRepository;
  const onWrite = vi.fn();

  beforeEach(async () => {
    adapter = new TestSqliteDatabase();
    repo = new SavedScheduleRepository(await adapter.connect(), onWrite);
    onWrite.mockClear();
  });
  afterEach(() => adapter.close());

  it("saves one row per item and changes it in place", async () => {
    await repo.save("backup", "1", "a", T2);
    await repo.save("backup", "1", "b", T3);
    await repo.save("snippets", "1", "c", T1);
    expect(await repo.find("backup", "1")).toMatchObject({
      timing: "b",
      nextRunAt: T3,
      lastRunAt: null,
    });
    expect(await repo.find("backup", "2")).toBeNull();
  });

  it("lists what is due for the kinds asked, oldest first", async () => {
    await repo.save("backup", "late", "a", T2);
    await repo.save("backup", "first", "a", T1);
    await repo.save("backup", "later", "a", T3);
    await repo.save("other", "1", "a", T1);
    const due = await repo.listDue(["backup"], T2);
    expect(due.map((row) => row.item)).toEqual(["first", "late"]);
    expect(await repo.listDue([], T3)).toEqual([]);
  });

  it("lets only one of two takers move a row on", async () => {
    await repo.save("backup", "1", "a", T1);
    const [row] = await repo.listDue(["backup"], T1);
    expect(await repo.advance(row, T2, T1)).toBe(true);
    expect(await repo.advance(row, T2, T1)).toBe(false);
    expect(await repo.find("backup", "1")).toMatchObject({
      nextRunAt: T2,
      lastRunAt: T1,
    });
  });

  it("drops a row with no next run", async () => {
    await repo.save("backup", "1", "a", T1);
    const row = (await repo.find("backup", "1"))!;
    expect(await repo.advance(row, null, T1)).toBe(true);
    expect(await repo.find("backup", "1")).toBeNull();
  });

  it("deletes one item", async () => {
    await repo.save("backup", "1", "a", T1);
    await repo.save("backup", "2", "a", T1);
    onWrite.mockClear();
    await repo.delete("backup", "1");
    await repo.delete("backup", "none");
    expect(onWrite).toHaveBeenCalledOnce();
    expect(await repo.listDue(["backup"], T1)).toHaveLength(1);
  });
});
