/**
 * A week of ups and downs through the real status alerter and alert hub, with
 * restarts and the March clock change, checked message by message.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { FeatureContext } from "../../../features/types.js";
import { StatusAlerter } from "../../../features/host-status/alerts.js";
import { addChannel, startServer, type TestServer } from "../alerts/helpers.js";

vi.mock("../../../database/repositories/factory.js", async (actual) => ({
  ...(await actual<
    typeof import("../../../database/repositories/factory.js")
  >()),
  createCurrentHostResolutionRepository: () => ({
    listHostPlacements: async (ids: number[]) =>
      ids.map((id) => ({
        id,
        ownerId: "alice",
        name: `web${id}`,
        ip: `10.0.0.${id}`,
        folder: null,
      })),
  }),
  createCurrentUserRepository: () => ({
    listByIds: async (ids: string[]) => ids.map((id) => ({ id, username: id })),
  }),
}));
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      hostAccessChecker: async () => () => ({ hasAccess: true }),
      requireAdmin: () => () => {},
    }),
  },
}));

const ZONE = "America/Chicago";
const MINUTE = 60_000;
/** Thursday 2027-03-11 00:00 in Chicago. The clocks go forward on Sunday. */
const START = Date.parse("2027-03-11T06:00:00Z");
const HOSTS = [1, 2, 3, 4, 5, 6];
const HOST_ROWS = HOSTS.map((id) => ({
  id,
  userId: "alice",
  name: `web${id}`,
  ip: `10.0.0.${id}`,
  port: 22,
  username: "root",
  tags: null,
  folder: null,
  authType: "password",
}));

const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE,
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const localTime = (at: number) =>
  clock.format(at).replace(",", "").replace(/\s+/g, " ");

/** The instant of a local "day hh:mm" in the week. */
function at(day: string, time: string): number {
  const wanted = `${day} ${time}`;
  for (let t = START; t < START + 8 * 24 * 60 * MINUTE; t += MINUTE) {
    if (localTime(t) === wanted) return t;
  }
  throw new Error(`no such time: ${wanted}`);
}

type State = "online" | "offline";

function createWorld() {
  const names = new Database(":memory:");
  names.exec("CREATE TABLE ssh_data (id INTEGER PRIMARY KEY, name TEXT)");
  for (const id of HOSTS) {
    names.prepare("INSERT INTO ssh_data VALUES (?, ?)").run(id, `web${id}`);
  }
  const hosts = new Map<number, State>(HOSTS.map((id) => [id, "online"]));
  const kv = new Map<string, unknown>();
  const messages: string[] = [];
  let server: TestServer | null = null;
  let alerter: StatusAlerter | null = null;
  let seen = 0;

  const ctx = {
    settings: { get: async () => true },
    db: { client: () => drizzle(names) },
    kv: {
      get: async (key: string) => kv.get(key),
      set: async (key: string, value: unknown) => {
        kv.set(key, JSON.parse(JSON.stringify(value)));
      },
    },
    // The real listener, which marks the problem over.
    events: {
      emit: (topic: string, payload: unknown) =>
        server!.mock.ctx.events.emit(topic, payload),
    },
    log: {
      warn: (message: string) => {
        throw new Error(message);
      },
    },
    notify: {
      send: (notification: { context: Record<string, unknown> }) =>
        server!.hub.deliver({
          source: "host-status",
          recipients: ["alice"],
          notification: notification as never,
        }),
    },
  } as unknown as FeatureContext;

  const report = (id: number, previous: State | null) =>
    alerter!.change({
      hostId: id,
      ownerUserId: "alice",
      status: hosts.get(id)!,
      previous,
      online: hosts.get(id) === "online",
    });

  /** Notes what each channel was sent since the last look. */
  function collect() {
    for (const call of server!.fetches.slice(seen)) {
      const channel = call.url.split("/").pop()!;
      const { title } = JSON.parse(String(call.init!.body)) as {
        title: string;
      };
      messages.push(`${localTime(Date.now())} ${channel}: ${title}`);
    }
    seen = server!.fetches.length;
  }

  return {
    messages,
    get server() {
      return server!;
    },
    async start() {
      server = await startServer({
        hosts: HOST_ROWS,
        db: server?.db,
        settings: { announcements: false },
      });
      seen = 0;
      alerter = new StatusAlerter(ctx, () => HOSTS.length);
      await alerter.load();
      for (const id of HOSTS) await report(id, null);
    },
    async stop() {
      collect();
      await server!.close({ keepDb: true });
      alerter = null;
    },
    async set(ids: number[], state: State) {
      for (const id of ids) {
        const previous = hosts.get(id)!;
        hosts.set(id, state);
        if (alerter && previous !== state) await report(id, previous);
      }
    },
    /** One minute of the server's own timers. */
    async tick() {
      if (!alerter) return;
      await alerter.tick();
      await server!.mock.scheduled
        .find((job) => job.kind === "every" && job.ms === MINUTE)!
        .fn();
      collect();
    },
    async close() {
      await server?.close();
    },
  };
}

type World = ReturnType<typeof createWorld>;

async function setUp(world: World) {
  const every = [0, 1, 2, 3, 4, 5, 6];
  const hook = (name: string, extra: Record<string, unknown> = {}) =>
    addChannel(world.server, {
      name,
      type: "webhook",
      config: { url: `https://hooks.example/${name}` },
      ...extra,
    });
  const ops = await hook("ops");
  const night = await hook("night", {
    quiet: { days: every, from: "22:00", to: "07:00", zone: ZONE },
  });
  const digest = await hook("digest", {
    summary: { every: "daily", time: "08:00", zone: ZONE },
  });
  const rule = (body: Record<string, unknown>) =>
    world.server.request("POST", "/rules", {
      body: { match: "*", minSeverity: "warning", ...body },
    });
  await rule({
    name: "ops",
    channelIds: [ops],
    repeatMinutes: 60,
    repeatCount: 1,
  });
  await rule({ name: "others", channelIds: [night, digest] });
  // Sunday 2 to 3 AM, which does not exist on the night the clocks change.
  await world.server.request("POST", "/maintenance", {
    body: {
      hostId: 3,
      repeat: { days: [0], from: "02:00", to: "03:00", zone: ZONE },
    },
  });
}

/** A warning that is not about a host, so quiet hours hold it. */
const disk = (world: World) => () =>
  world.server.hub.deliver({
    source: "termix",
    recipients: ["alice"],
    notification: {
      title: "Disk nearly full",
      severity: "warning",
      category: "termix.disk",
    },
  });

function script(world: World): [number, () => Promise<unknown>][] {
  const down = (day: string, time: string, ...ids: number[]) =>
    [at(day, time), () => world.set(ids, "offline")] as [
      number,
      () => Promise<unknown>,
    ];
  const up = (day: string, time: string, ...ids: number[]) =>
    [at(day, time), () => world.set(ids, "online")] as [
      number,
      () => Promise<unknown>,
    ];
  const off = (day: string, time: string) =>
    [at(day, time), () => world.stop()] as [number, () => Promise<unknown>];
  const on = (day: string, time: string) =>
    [at(day, time), () => world.start()] as [number, () => Promise<unknown>];

  const flaps: [number, () => Promise<unknown>][] = [];
  for (let round = 0; round < 6; round++) {
    const minute = String(round * 6).padStart(2, "0");
    const later = String(round * 6 + 3).padStart(2, "0");
    flaps.push(down("Mon", `10:${minute}`, 5), up("Mon", `10:${later}`, 5));
  }

  return [
    down("Thu", "10:00", 1),
    up("Thu", "10:20", 1),
    // At night, a warning waits for the morning.
    [at("Thu", "23:00"), disk(world)],
    // A restart while web1 is down; it comes back while Termix is off.
    down("Fri", "13:50", 1),
    off("Fri", "14:00"),
    up("Fri", "14:05", 1),
    on("Fri", "14:10"),
    // Termix loses its network: every host at once.
    down("Fri", "15:00", ...HOSTS),
    up("Fri", "15:20", ...HOSTS),
    // Sunday's window runs from 3 to 4 once 2 AM is skipped.
    down("Sun", "03:05", 3, 4),
    up("Sun", "03:30", 3, 4),
    // Still down after the window, so it is told then.
    down("Sun", "03:40", 3),
    up("Sun", "04:30", 3),
    ...flaps,
    // A restart with nothing changed says nothing.
    off("Tue", "08:30"),
    on("Tue", "08:35"),
    // A long outage is repeated once.
    down("Tue", "12:00", 6),
    up("Tue", "15:00", 6),
    // A host that goes down while Termix is off.
    off("Wed", "09:00"),
    down("Wed", "09:10", 2),
    on("Wed", "09:30"),
    up("Wed", "10:00", 2),
  ];
}

let world: World;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  world = createWorld();
  await world.start();
  await setUp(world);
});

afterEach(async () => {
  await world.close();
  vi.useRealTimers();
});

describe("a week of ups and downs", () => {
  it("sends exactly these messages", { timeout: 120_000 }, async () => {
    const steps = script(world).sort((a, b) => a[0] - b[0]);
    const end = at("Thu", "00:00") + 7 * 24 * 60 * MINUTE;
    for (let now = START; now <= end; now += MINUTE) {
      vi.setSystemTime(now);
      while (steps.length && steps[0][0] <= now) await steps.shift()![1]();
      await world.tick();
    }
    expect(steps).toEqual([]);
    expect(world.messages).toEqual([
      "Thu 10:01 ops: web1 is offline",
      "Thu 10:01 night: web1 is offline",
      "Thu 10:01 digest: web1 is offline",
      "Thu 10:20 ops: web1 is back online",
      "Thu 10:20 night: web1 is back online",
      "Thu 10:20 digest: web1 is back online",
      "Thu 23:00 ops: Disk nearly full",
      "Fri 00:00 ops: Unread: Disk nearly full",
      "Fri 07:00 night: Disk nearly full",
      "Fri 08:00 digest: Daily summary: 1 alert",
      "Fri 13:51 ops: web1 is offline",
      "Fri 13:51 night: web1 is offline",
      "Fri 13:51 digest: web1 is offline",
      "Fri 14:10 ops: web1 is back online",
      "Fri 14:10 night: web1 is back online",
      "Fri 14:10 digest: web1 is back online",
      "Fri 15:01 ops: 6 hosts went offline together",
      "Fri 15:01 night: 6 hosts went offline together",
      "Fri 15:01 digest: 6 hosts went offline together",
      "Fri 15:20 ops: 6 hosts are back online",
      "Fri 15:20 night: 6 hosts are back online",
      "Fri 15:20 digest: 6 hosts are back online",
      "Sun 03:06 ops: web4 is offline",
      "Sun 03:06 night: web4 is offline",
      "Sun 03:06 digest: web4 is offline",
      "Sun 03:30 ops: web4 is back online",
      "Sun 03:30 night: web4 is back online",
      "Sun 03:30 digest: web4 is back online",
      "Sun 04:00 ops: web3 is offline",
      "Sun 04:00 night: web3 is offline",
      "Sun 04:00 digest: web3 is offline",
      "Sun 04:30 ops: web3 is back online",
      "Sun 04:30 night: web3 is back online",
      "Sun 04:30 digest: web3 is back online",
      "Mon 10:01 ops: web5 is offline",
      "Mon 10:01 night: web5 is offline",
      "Mon 10:01 digest: web5 is offline",
      "Mon 10:03 ops: web5 is back online",
      "Mon 10:03 night: web5 is back online",
      "Mon 10:03 digest: web5 is back online",
      "Mon 10:07 ops: web5 is offline",
      "Mon 10:07 night: web5 is offline",
      "Mon 10:07 digest: web5 is offline",
      "Mon 10:09 ops: web5 is back online",
      "Mon 10:09 night: web5 is back online",
      "Mon 10:09 digest: web5 is back online",
      "Mon 10:13 ops: web5 is offline",
      "Mon 10:13 night: web5 is offline",
      "Mon 10:13 digest: web5 is offline",
      "Mon 10:15 ops: web5 is back online",
      "Mon 10:15 night: web5 is back online",
      "Mon 10:15 digest: web5 is back online",
      "Mon 10:19 ops: web5 keeps going up and down",
      "Mon 10:19 night: web5 keeps going up and down",
      "Mon 10:19 digest: web5 keeps going up and down",
      "Mon 10:48 ops: web5 is back online",
      "Mon 10:48 night: web5 is back online",
      "Mon 10:48 digest: web5 is back online",
      "Tue 12:01 ops: web6 is offline",
      "Tue 12:01 night: web6 is offline",
      "Tue 12:01 digest: web6 is offline",
      "Tue 13:01 ops: Unread: web6 is offline",
      "Tue 15:00 ops: web6 is back online",
      "Tue 15:00 night: web6 is back online",
      "Tue 15:00 digest: web6 is back online",
      "Wed 09:32 ops: web2 is offline",
      "Wed 09:32 night: web2 is offline",
      "Wed 09:32 digest: web2 is offline",
      "Wed 10:00 ops: web2 is back online",
      "Wed 10:00 night: web2 is back online",
      "Wed 10:00 digest: web2 is back online",
    ]);
  });
});
