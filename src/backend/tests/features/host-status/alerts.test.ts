import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../database/db/connection.js", () => ({ getDb: vi.fn() }));

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { FeatureContext } from "../../../features/types.js";
import { StatusAlerter } from "../../../features/host-status/alerts.js";
import { planOutage } from "../../../hosts/maintenance.js";

const MINUTE = 60_000;
const START = Date.parse("2027-01-13T12:00:00Z");

interface Sent {
  title: string;
  body?: string;
  category: string;
  context: Record<string, unknown>;
}

interface Options {
  setting?: boolean;
  /** Saved state, as left by the run before a restart. */
  kv?: Map<string, unknown>;
  checked?: number;
}

function fake(options: Options = {}) {
  const sqlite = new Database(":memory:");
  sqlite.exec("CREATE TABLE ssh_data (id INTEGER PRIMARY KEY, name TEXT)");
  for (let id = 1; id <= 8; id++) {
    sqlite.prepare("INSERT INTO ssh_data VALUES (?, ?)").run(id, `web${id}`);
  }
  const client = drizzle(sqlite);
  const sent: Sent[] = [];
  const resolved: string[] = [];
  const kv = options.kv ?? new Map<string, unknown>();
  const ctx = {
    settings: { get: async () => options.setting },
    db: { client: () => client },
    kv: {
      get: async (key: string) => kv.get(key),
      set: async (key: string, value: unknown) => {
        kv.set(key, JSON.parse(JSON.stringify(value)));
      },
    },
    events: {
      emit: (_topic: string, payload: { key: string }) =>
        resolved.push(payload.key),
    },
    log: { warn: vi.fn() },
    notify: {
      send: async (n: Sent) => {
        sent.push(n);
      },
    },
  } as unknown as FeatureContext;
  const alerter = new StatusAlerter(ctx, () => options.checked ?? Infinity);
  const titles = () => sent.map((n) => n.title);
  return { alerter, sent, titles, resolved, kv, ctx };
}

type Fake = ReturnType<typeof fake>;
type State = "online" | "offline";

function report(
  f: Fake,
  hostId: number,
  status: State,
  previous: State | null = status === "online" ? "offline" : "online",
) {
  return f.alerter.change({
    hostId,
    ownerUserId: "u1",
    status,
    previous,
    online: status === "online",
  });
}

/** Moves the clock in the alerter's own steps. */
async function wait(f: Fake, ms: number) {
  for (let passed = 0; passed < ms; passed += 5_000) {
    vi.setSystemTime(Date.now() + 5_000);
    await f.alerter.tick();
  }
}

async function down(f: Fake, ...ids: number[]) {
  for (const id of ids) await report(f, id, "offline");
  await wait(f, 15_000);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());

describe("host status alerts", () => {
  it("alerts the owner when a host goes down and when it is back", async () => {
    const f = fake();
    await down(f, 3);
    await report(f, 3, "online");
    expect(f.sent).toMatchObject([
      {
        title: "web3 is offline",
        severity: "critical",
        category: "host-status.offline",
        audience: { userId: "u1" },
        context: { hostId: 3, problemKey: "host-status:3" },
      },
      {
        title: "web3 is back online",
        category: "host-status.online",
        context: { resolvesKey: "host-status:3" },
      },
    ]);
  });

  it("names the host by id when it has no name", async () => {
    const f = fake();
    await down(f, 99);
    expect(f.titles()).toEqual(["#99 is offline"]);
  });

  it("says nothing about a host that was back before it was told", async () => {
    const f = fake();
    await report(f, 1, "offline");
    await report(f, 1, "online");
    await wait(f, 2 * MINUTE);
    expect(f.sent).toEqual([]);
  });

  it("stays quiet on the first sight of a host and when turned off", async () => {
    const first = fake();
    await report(first, 1, "offline", null);
    await report(first, 2, "online", null);
    await wait(first, 3 * MINUTE);
    expect(first.sent).toEqual([]);
    expect(first.resolved).toEqual(["host-status:2"]);
    const off = fake({ setting: false });
    await down(off, 1);
    expect(off.sent).toEqual([]);
  });

  it("tells what changed while Termix was not running, and once", async () => {
    const before = fake();
    await report(before, 1, "online", null);
    await report(before, 2, "online", null);
    await down(before, 2);
    expect(before.titles()).toEqual(["web2 is offline"]);

    // Restart: host 1 went down and host 2 came back meanwhile.
    const after = fake({ kv: before.kv });
    await after.alerter.load();
    await report(after, 1, "offline", null);
    await report(after, 2, "online", null);
    expect(after.titles()).toEqual(["web2 is back online"]);
    // A start is given longer, in case the network is not up yet.
    await wait(after, MINUTE);
    expect(after.titles()).toHaveLength(1);
    await wait(after, MINUTE);
    expect(after.titles()).toEqual(["web2 is back online", "web1 is offline"]);

    // Another restart with nothing changed says nothing.
    const again = fake({ kv: after.kv });
    await again.alerter.load();
    await report(again, 1, "offline", null);
    await report(again, 2, "online", null);
    await wait(again, 5 * MINUTE);
    expect(again.sent).toEqual([]);
  });

  it("waits out the moments after the computer slept", async () => {
    const f = fake();
    await report(f, 1, "online", null);
    await wait(f, MINUTE);
    vi.setSystemTime(Date.now() + 60 * MINUTE);
    await f.alerter.tick();
    await report(f, 1, "offline");
    await wait(f, 30_000);
    await report(f, 1, "online");
    await wait(f, 5 * MINUTE);
    expect(f.sent).toEqual([]);
  });

  it("closes the alert when host status alerts were turned off since", async () => {
    const kv = new Map<string, unknown>([
      ["alert-state", { hosts: { 1: false }, groups: [] }],
    ]);
    const f = fake({ setting: false, kv });
    await f.alerter.load();
    await report(f, 1, "online");
    expect(f.sent).toEqual([]);
    expect(f.resolved).toEqual(["host-status:1"]);
  });

  it("makes one alert of many hosts dropping, and one of them returning", async () => {
    const f = fake();
    await down(f, 1, 2, 3, 4, 5);
    expect(f.titles()).toEqual(["5 hosts went offline together"]);
    expect(f.sent[0].body).toContain("web1, web2, web3, web4, web5.");
    // Stragglers of the same trouble join without a word.
    await down(f, 6);
    expect(f.sent).toHaveLength(1);
    for (const id of [1, 2, 3, 4, 5, 6]) await report(f, id, "online");
    expect(f.titles()[1]).toBe("6 hosts are back online");
    expect(f.sent[1].context.resolvesKey).toBe(f.sent[0].context.problemKey);
    await wait(f, 10 * MINUTE);
    expect(f.sent).toHaveLength(2);
  });

  it("tells about hosts that stay down after the others return", async () => {
    const f = fake();
    await down(f, 1, 2, 3, 4, 5);
    for (const id of [1, 2, 3, 4]) await report(f, id, "online");
    await wait(f, 6 * MINUTE);
    expect(f.titles()).toEqual([
      "5 hosts went offline together",
      "4 hosts are back online",
      "web5 is offline",
    ]);
    expect(f.sent[1].body).toBe("1 is still offline.");
    await report(f, 5, "online");
    expect(f.titles()[3]).toBe("web5 is back online");
  });

  it("keeps a group over a restart", async () => {
    const before = fake();
    await down(before, 1, 2, 3, 4, 5);
    const after = fake({ kv: before.kv });
    await after.alerter.load();
    for (const id of [1, 2, 3, 4, 5]) await report(after, id, "online", null);
    expect(after.titles()).toEqual(["5 hosts are back online"]);
  });

  it("groups fewer when they are every host there is", async () => {
    const f = fake({ checked: 3 });
    await down(f, 1, 2, 3);
    expect(f.titles()).toEqual(["3 hosts went offline together"]);
    const two = fake({ checked: 4 });
    await down(two, 1, 2);
    expect(two.titles()).toEqual(["web1 is offline", "web2 is offline"]);
  });

  it("reports a host that flaps once, until it settles", async () => {
    const f = fake();
    for (let round = 0; round < 8; round++) {
      await down(f, 1);
      await report(f, 1, "online");
      await wait(f, MINUTE);
    }
    expect(f.titles()).toEqual([
      "web1 is offline",
      "web1 is back online",
      "web1 is offline",
      "web1 is back online",
      "web1 is offline",
      "web1 is back online",
      "web1 keeps going up and down",
    ]);
    await wait(f, 16 * MINUTE);
    expect(f.titles().at(-1)).toBe("web1 is back online");
    expect(f.sent).toHaveLength(8);
    await down(f, 1);
    expect(f.titles().at(-1)).toBe("web1 is offline");
  });

  it("files a planned outage at once and does not count it as flapping", async () => {
    const f = fake();
    for (let round = 0; round < 6; round++) {
      planOutage(1, Date.now() + 10 * MINUTE);
      await report(f, 1, "offline");
      expect(f.titles().at(-1)).toBe("web1 is offline");
      planOutage(1, null);
      await report(f, 1, "online");
    }
    expect(f.titles()).not.toContain("web1 keeps going up and down");
  });

  it("closes what was open when a host is no longer checked", async () => {
    const f = fake();
    await down(f, 1);
    await f.alerter.forget(1);
    expect(f.resolved).toContain("host-status:1");
    await report(f, 1, "offline", null);
    await wait(f, 3 * MINUTE);
    expect(f.sent).toHaveLength(1);

    const group = fake();
    await down(group, 1, 2, 3, 4, 5);
    for (const id of [1, 2, 3, 4, 5]) await group.alerter.forget(id);
    expect(group.resolved).toContain(group.sent[0].context.problemKey);
    expect(group.sent).toHaveLength(1);
  });
});
