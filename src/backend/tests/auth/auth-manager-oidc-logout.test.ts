import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sqlite: null as {
    exec: (sql: string) => void;
    prepare: (sql: string) => {
      all: () => Array<Record<string, unknown>>;
      run: (...values: unknown[]) => unknown;
    };
  } | null,
}));

vi.mock("../../database/db/connection.js", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const sqlite = new Database(":memory:");
  mocks.sqlite = sqlite;
  const db = drizzle(sqlite);
  return {
    db,
    getDb: () => db,
  };
});

vi.mock("../../crypto/user-keys.js", () => ({
  UserKeyManager: {
    getInstance: () => ({
      invalidate: vi.fn(),
      tryGetUserDEK: vi.fn(() => null),
      hasUserDEK: vi.fn(() => true),
    }),
  },
}));

vi.mock("../../crypto/system-crypto.js", () => ({
  SystemCrypto: { getInstance: () => ({}) },
}));

vi.mock("../../crypto/data-crypto.js", () => ({
  DataCrypto: { getInstance: () => ({}) },
}));

vi.mock("../../logging/logger.js", () => ({
  authLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
  databaseLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

const { AuthManager } = await import("../../auth/auth-manager.js");
const authManager = AuthManager.getInstance();

type SessionInput = {
  id: string;
  userId: string;
  sub: string;
  sid: string | null;
  providerId: number | null;
};

function insertSession({ id, userId, sub, sid, providerId }: SessionInput) {
  mocks
    .sqlite!.prepare(
      `INSERT INTO sessions (
        id, user_id, jwt_token, device_type, device_info,
        external_session_ref,
        created_at, expires_at, last_active_at
      ) VALUES (?, ?, ?, 'browser', 'test', ?, ?, ?, ?)`,
    )
    .run(
      id,
      userId,
      `token-${id}`,
      JSON.stringify({ providerId, sub, sid }),
      "2026-07-10T00:00:00.000Z",
      "2026-07-11T00:00:00.000Z",
      "2026-07-10T00:00:00.000Z",
    );
}

function sessionIds(): string[] {
  return mocks
    .sqlite!.prepare("SELECT id FROM sessions ORDER BY id")
    .all()
    .map((row) => String(row.id));
}

describe("AuthManager.revokeSessionsByExternalSession", () => {
  beforeAll(() => {
    mocks.sqlite!.exec(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        jwt_token TEXT NOT NULL,
        device_type TEXT NOT NULL,
        device_info TEXT NOT NULL,
        external_session_ref TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_active_at TEXT NOT NULL
      )
    `);
  });

  beforeEach(() => {
    mocks.sqlite!.exec("DELETE FROM sessions");
  });

  it("revokes only the matching provider session when sid is present", async () => {
    insertSession({
      id: "matching",
      userId: "user-1",
      sub: "subject-1",
      sid: "session-1",
      providerId: 7,
    });
    insertSession({
      id: "other-provider",
      userId: "user-1",
      sub: "subject-1",
      sid: "session-1",
      providerId: 8,
    });
    insertSession({
      id: "other-session",
      userId: "user-1",
      sub: "subject-1",
      sid: "session-2",
      providerId: 7,
    });

    await expect(
      authManager.revokeSessionsByExternalSession({
        providerId: 7,
        sub: "subject-1",
        sid: "session-1",
      }),
    ).resolves.toBe(1);

    expect(sessionIds()).toEqual(["other-provider", "other-session"]);
  });

  it("revokes all provider sessions for a subject when sid is absent", async () => {
    insertSession({
      id: "first",
      userId: "user-1",
      sub: "subject-1",
      sid: "session-1",
      providerId: 7,
    });
    insertSession({
      id: "second",
      userId: "user-1",
      sub: "subject-1",
      sid: "session-2",
      providerId: 7,
    });
    insertSession({
      id: "other-subject",
      userId: "user-2",
      sub: "subject-2",
      sid: null,
      providerId: 7,
    });

    await expect(
      authManager.revokeSessionsByExternalSession({
        providerId: 7,
        sub: "subject-1",
      }),
    ).resolves.toBe(2);

    expect(sessionIds()).toEqual(["other-subject"]);
  });

  it("ends only its own sessions for the provider set in the environment", async () => {
    for (const [id, providerId] of [
      ["env", null],
      ["other-provider", 7],
    ] as const) {
      insertSession({
        id,
        userId: id,
        sub: "subject-1",
        sid: null,
        providerId,
      });
    }
    await expect(
      authManager.revokeSessionsByExternalSession({
        providerId: null,
        sub: "subject-1",
      }),
    ).resolves.toBe(1);
    expect(sessionIds()).toEqual(["other-provider"]);
  });

  it("leaves sessions with no or a broken reference alone", async () => {
    mocks
      .sqlite!.prepare(
        `INSERT INTO sessions (
          id, user_id, jwt_token, device_type, device_info,
          external_session_ref, created_at, expires_at, last_active_at
        ) VALUES (?, 'user-1', 't', 'browser', 'test', ?, 'a', 'b', 'c')`,
      )
      .run("broken", "{not json");
    mocks
      .sqlite!.prepare(
        `INSERT INTO sessions (
          id, user_id, jwt_token, device_type, device_info,
          external_session_ref, created_at, expires_at, last_active_at
        ) VALUES (?, 'user-1', 't', 'browser', 'test', NULL, 'a', 'b', 'c')`,
      )
      .run("password");

    await expect(
      authManager.revokeSessionsByExternalSession({ sub: "subject-1" }),
    ).resolves.toBe(0);
    expect(sessionIds()).toEqual(["broken", "password"]);
  });

  it("does not persist when no session matches", async () => {
    await expect(
      authManager.revokeSessionsByExternalSession({
        providerId: 7,
        sid: "missing",
      }),
    ).resolves.toBe(0);
  });

  it("propagates persistence failures so the provider can retry", async () => {
    insertSession({
      id: "matching",
      userId: "user-1",
      sub: "subject-1",
      sid: "session-1",
      providerId: 7,
    });
    mocks.sqlite!.exec(
      "CREATE TRIGGER full BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'disk full'); END",
    );

    await expect(
      authManager.revokeSessionsByExternalSession({
        providerId: 7,
        sid: "session-1",
      }),
    ).rejects.toThrow("disk full");
  });
});
