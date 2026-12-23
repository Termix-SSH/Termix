import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestSqliteDatabase } from "./test-support.js";
import {
  LOGIN_HISTORY_KEEP,
  LoginHistoryRepository,
} from "../../../database/repositories/login-history-repository.js";

describe("LoginHistoryRepository", () => {
  let adapter: TestSqliteDatabase;
  let history: LoginHistoryRepository;
  const onWrite = vi.fn();

  beforeEach(async () => {
    adapter = new TestSqliteDatabase();
    const context = await adapter.connect();
    await adapter.exec(`
      INSERT INTO users (id, username, password_hash) VALUES
        ('user-1', 'admin', 'hash'),
        ('user-2', 'user', 'hash');
    `);
    history = new LoginHistoryRepository(context, onWrite);
  });
  afterEach(() => adapter.close());

  const entry = (
    userId: string,
    success: boolean,
    ipAddress = "192.0.2.1",
  ) => ({
    userId,
    success,
    ipAddress,
    createdAt: new Date().toISOString(),
    method: "password",
    device: "Firefox on Linux",
    reason: success ? null : "wrong_password",
  });

  it("lists one user's tries, newest first", async () => {
    await history.add(entry("user-1", true, "192.0.2.1"));
    await history.add(entry("user-1", false, "192.0.2.2"));
    await history.add(entry("user-2", true));
    expect(
      (await history.listByUserId("user-1")).map((row) => [
        row.ipAddress,
        row.success,
        row.reason,
      ]),
    ).toEqual([
      ["192.0.2.2", false, "wrong_password"],
      ["192.0.2.1", true, null],
    ]);
    expect(onWrite).toHaveBeenCalled();
  });

  it("keeps the good sign ins when somebody floods it with wrong tries", async () => {
    await history.add(entry("user-1", true));
    await history.add(entry("user-2", false));
    for (let i = 0; i < LOGIN_HISTORY_KEEP + 20; i++) {
      await history.add(entry("user-1", false, `198.51.100.${i}`));
    }
    const rows = await history.listByUserId("user-1");
    expect(rows.filter((row) => row.success)).toHaveLength(1);
    const failed = rows.filter((row) => !row.success);
    expect(failed).toHaveLength(LOGIN_HISTORY_KEEP);
    expect(failed[0].ipAddress).toBe(`198.51.100.${LOGIN_HISTORY_KEEP + 19}`);
    expect(await history.listByUserId("user-2")).toHaveLength(1);
  });

  it("forgets a deleted user", async () => {
    await history.add(entry("user-1", true));
    await history.add(entry("user-2", true));
    await history.deleteByUserId("user-1");
    expect(await history.listByUserId("user-1")).toEqual([]);
    expect(await history.listByUserId("user-2")).toHaveLength(1);
  });
});
