import { describe, expect, it, vi } from "vitest";

vi.mock("../../../database/db/connection.js", () => ({ getDb: vi.fn() }));

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { FeatureContext } from "../../../features/types.js";
import { sendStatusAlert } from "../../../features/host-status/alerts.js";

function fake(setting?: boolean, name: string | null = "web") {
  const sqlite = new Database(":memory:");
  sqlite.exec("CREATE TABLE ssh_data (id INTEGER PRIMARY KEY, name TEXT)");
  if (name) sqlite.prepare("INSERT INTO ssh_data VALUES (3, ?)").run(name);
  const client = drizzle(sqlite);
  const sent: Array<Record<string, unknown>> = [];
  const ctx = {
    settings: { get: async () => setting },
    db: { client: () => client },
    notify: {
      send: async (n: Record<string, unknown>) => {
        sent.push(n);
      },
    },
  } as unknown as FeatureContext;
  return { ctx, sent };
}

const down = {
  hostId: 3,
  ownerUserId: "u1",
  status: "offline" as const,
  previous: "online" as const,
  online: false,
};

describe("host status alerts", () => {
  it("alerts the owner when a host goes down and when it is back", async () => {
    const { ctx, sent } = fake();
    await sendStatusAlert(ctx, down);
    await sendStatusAlert(ctx, {
      ...down,
      status: "online",
      previous: "offline",
      online: true,
    });
    expect(sent.map((n) => n.category)).toEqual([
      "host-status.offline",
      "host-status.online",
    ]);
    expect(sent[0]).toMatchObject({
      title: "web is offline",
      audience: { userId: "u1" },
    });
  });

  it("names the host by id when it has no name", async () => {
    const { ctx, sent } = fake(undefined, null);
    await sendStatusAlert(ctx, down);
    expect(sent[0]).toMatchObject({ title: "#3 is offline" });
  });

  it("stays quiet on the first reading and when turned off", async () => {
    const first = fake();
    await sendStatusAlert(first.ctx, { ...down, previous: null });
    const off = fake(false);
    await sendStatusAlert(off.ctx, down);
    expect(first.sent).toHaveLength(0);
    expect(off.sent).toHaveLength(0);
  });
});
