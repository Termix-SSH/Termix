import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planOutage } from "../../../hosts/maintenance.js";
import { addChannel, startServer, type TestServer } from "./helpers";

const core = vi.hoisted(() => ({
  editors: new Set<string>(["alice"]),
  placement: {
    ownerId: "alice",
    name: "web",
    ip: "10.0.0.5",
    folder: "Home / Lab" as string | null,
  },
}));
vi.mock("../../../database/repositories/factory.js", async (actual) => ({
  ...(await actual<
    typeof import("../../../database/repositories/factory.js")
  >()),
  createCurrentHostResolutionRepository: () => ({
    listHostPlacements: async (ids: number[]) =>
      ids.includes(1) ? [{ id: 1, ...core.placement }] : [],
  }),
  createCurrentUserRepository: () => ({
    listByIds: async (ids: string[]) => ids.map((id) => ({ id, username: id })),
  }),
}));
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      hostAccessChecker: async (userId: string) => () => ({
        hasAccess: core.editors.has(userId),
      }),
      requireAdmin: () => () => {},
    }),
  },
}));

const HOSTS = [
  {
    id: 1,
    userId: "alice",
    name: "web",
    ip: "10.0.0.5",
    port: 22,
    username: "root",
    tags: null,
    folder: "Home / Lab",
    authType: "password",
  },
];
const START = Date.parse("2027-01-13T12:00:00Z");
const MINUTE = 60_000;

let server: TestServer | null = null;

beforeEach(() => {
  core.editors = new Set(["alice"]);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(async () => {
  await server?.close();
  server = null;
  vi.useRealTimers();
});

async function start(
  db?: TestServer["db"],
  respond?: (url: string) => Response,
) {
  server = await startServer({
    hosts: HOSTS,
    db,
    respond,
    settings: {
      announcements: false,
      publicUrl: "https://termix.example.com",
    },
  });
  return server;
}

const hook = (s: TestServer, name: string, extra = {}) =>
  addChannel(s, {
    name,
    type: "webhook",
    config: { url: `https://hooks.example/${name}` },
    ...extra,
  });

async function rule(s: TestServer, body: Record<string, unknown>) {
  const res = await s.request("POST", "/rules", {
    body: { name: "all", match: "*", minSeverity: "warning", ...body },
  });
  expect(res.status).toBe(201);
}

const DOWN = {
  title: "web is down",
  severity: "warning" as const,
  category: "host-status.offline",
  context: { hostId: 1, hostName: "web", problemKey: "host-status:1" },
};

const deliver = (s: TestServer, notification = {}) =>
  s.hub.deliver({
    source: "host-status",
    recipients: ["alice"],
    notification: { ...DOWN, ...notification },
  });

/** Moves the clock on and runs the delivery round. */
async function after(s: TestServer, minutes: number) {
  vi.setSystemTime(Date.now() + minutes * MINUTE);
  const job = s.mock.scheduled.find(
    (entry) => entry.kind === "every" && entry.ms === MINUTE,
  )!;
  await job.fn();
}

const sentTo = (s: TestServer) =>
  s.fetches
    .filter((call) => call.url.startsWith("https://hooks.example/"))
    .map((call) => call.url.split("/").pop());

const lastBody = (s: TestServer) =>
  JSON.parse(String(s.fetches.at(-1)!.init!.body)) as {
    title: string;
    message: string;
  };

const inbox = async (s: TestServer) =>
  (await s.request("GET", "/items")).body as {
    items: { id: number; muted?: boolean; readAt: string | null }[];
    unread: number;
  };

describe("a muted host", () => {
  it("sends nothing in the window and reports after it if still down", async () => {
    const s = await start();
    await rule(s, { channelIds: [await hook(s, "ops")] });
    const made = await s.request("POST", "/maintenance", {
      body: { hostId: 1, minutes: 60, reason: "updates" },
    });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ createdBy: "alice", active: true });

    await deliver(s);
    expect(sentTo(s)).toEqual([]);
    const muted = await inbox(s);
    expect(muted.items[0].muted).toBe(true);
    expect(muted.unread).toBe(0);
    expect(
      s.mock.emitted.filter((e) => e.topic === "plugin.alerts.fired"),
    ).toEqual([]);

    await after(s, 59);
    expect(sentTo(s)).toEqual([]);
    await after(s, 2);
    expect(sentTo(s)).toEqual(["ops"]);
    const now = await inbox(s);
    expect(now.items[0].muted).toBeFalsy();
    expect(now.unread).toBe(1);
    await after(s, 5);
    expect(sentTo(s)).toEqual(["ops"]);
  });

  it("stays quiet when the trouble ended inside the window", async () => {
    const s = await start();
    await rule(s, { channelIds: [await hook(s, "ops")] });
    await s.request("POST", "/maintenance", {
      body: { folder: "Home", minutes: 60 },
    });
    await deliver(s);
    await deliver(s, {
      title: "web is back",
      severity: "success",
      context: { hostId: 1, resolvesKey: "host-status:1" },
    });
    await after(s, 61);
    expect(sentTo(s)).toEqual([]);
  });

  it("is quiet while someone restarts the host, and reports it if it stays down", async () => {
    const s = await start();
    await rule(s, { channelIds: [await hook(s, "ops")] });
    planOutage(1, Date.now() + 15 * 60_000);
    try {
      await deliver(s);
      await after(s, 14);
      expect(sentTo(s)).toEqual([]);
      expect((await inbox(s)).unread).toBe(0);
      await after(s, 2);
      expect(sentTo(s)).toEqual(["ops"]);
    } finally {
      planOutage(1, null);
    }
  });

  it("sends what is still down once the window is ended early", async () => {
    const s = await start();
    await rule(s, { channelIds: [await hook(s, "ops")] });
    const made = await s.request("POST", "/maintenance", {
      body: { hostId: 1, minutes: 240 },
    });
    await deliver(s);
    vi.setSystemTime(Date.now() + MINUTE);
    const ended = await s.request("DELETE", `/maintenance/${made.body.id}`);
    expect(ended.status).toBe(200);
    await after(s, 1);
    expect(sentTo(s)).toEqual(["ops"]);
    expect((await s.request("GET", "/maintenance")).body).toEqual([]);
    expect(s.mock.audits.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(["maintenance_start", "maintenance_end"]),
    );
  });

  it("shows who muted it and why, to those who can see the host", async () => {
    const s = await start();
    await s.request("POST", "/maintenance", {
      body: { hostId: 1, minutes: 30, reason: "updates" },
    });
    const muted = await s.request("GET", "/maintenance/hosts", { user: "bob" });
    expect(muted.body).toEqual([
      expect.objectContaining({ hostId: 1, by: "alice", reason: "updates" }),
    ]);
    const seen = async () =>
      (await s.request("GET", "/maintenance", { user: "bob" })).body[0];
    expect(await seen()).toMatchObject({ hostName: "web", canRemove: false });
    core.editors.add("bob");
    expect(await seen()).toMatchObject({ hostName: "web", canRemove: true });
  });

  it("leaves out the window of a host that is gone", async () => {
    const s = await start();
    await s.request("POST", "/maintenance", {
      body: { hostId: 1, minutes: 30 },
    });
    expect((await s.request("GET", "/maintenance")).body).toHaveLength(1);
    s.mock.ctx.hosts.list = async () => [];
    expect((await s.request("GET", "/maintenance")).body).toEqual([]);
  });

  it("refuses a window without edit rights or with bad times", async () => {
    const s = await start();
    for (const [body, status] of [
      [{ hostId: 1 }, 400],
      [{ hostId: 1, folder: "Home", minutes: 5 }, 400],
      [{ hostId: 1, until: "2020-01-01T00:00:00Z" }, 400],
      [{ hostId: 1, repeat: { days: [], from: "1", to: "2" } }, 400],
      [{ folder: "Elsewhere", minutes: 5 }, 403],
    ] as const) {
      const res = await s.request("POST", "/maintenance", { body });
      expect(res.status).toBe(status);
    }
    expect((await s.request("DELETE", "/maintenance/99")).status).toBe(404);
  });

  it("mutes on the repeating days only", async () => {
    const s = await start();
    await rule(s, { channelIds: [await hook(s, "ops")] });
    // START is a Wednesday.
    await s.request("POST", "/maintenance", {
      body: {
        hostId: 1,
        repeat: { days: [3], from: "11:00", to: "13:00", zone: "UTC" },
      },
    });
    await deliver(s);
    expect(sentTo(s)).toEqual([]);
    await after(s, 61);
    expect(sentTo(s)).toEqual(["ops"]);
  });
});

describe("repeats", () => {
  async function repeating(s: TestServer) {
    const ops = await hook(s, "ops");
    const boss = await hook(s, "boss");
    await rule(s, {
      channelIds: [ops],
      repeatMinutes: 5,
      repeatCount: 2,
      escalateChannelId: boss,
    });
  }

  it("repeats, then goes to the second channel once", async () => {
    const s = await start();
    await repeating(s);
    await deliver(s);
    expect(lastBody(s).message).toContain(
      "Mark as read: https://termix.example",
    );
    for (let round = 0; round < 6; round++) await after(s, 5);
    expect(sentTo(s)).toEqual(["ops", "ops", "ops", "boss"]);
    expect(lastBody(s).title).toBe("Unread: web is down");
  });

  it("stops once read through the signed link", async () => {
    const s = await start();
    await repeating(s);
    await deliver(s);
    const link = /Mark as read: (\S+)/.exec(lastBody(s).message)![1];
    const path = new URL(link).pathname.replace("/plugin-api/alerts", "");

    const page = await fetch(`${s.url}${path}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Mark as read");
    // Looking at the page changes nothing.
    expect((await inbox(s)).unread).toBe(1);
    expect((await fetch(`${s.url}${path}x`)).status).toBe(404);
    expect((await fetch(`${s.url}${path}`, { method: "POST" })).status).toBe(
      200,
    );
    expect((await inbox(s)).unread).toBe(0);
    expect(await (await fetch(`${s.url}${path}`)).text()).toContain(
      "Already read",
    );

    for (let round = 0; round < 6; round++) await after(s, 5);
    expect(sentTo(s)).toEqual(["ops"]);

    vi.setSystemTime(Date.now() + 8 * 24 * 60 * MINUTE);
    expect((await fetch(`${s.url}${path}`)).status).toBe(404);
  });

  it("stops when the trouble ends", async () => {
    const s = await start();
    await repeating(s);
    await deliver(s);
    s.mock.ctx.events.emit("plugin.alerts.problem_resolved", {
      key: "host-status:1",
    });
    await new Promise((resolve) => setImmediate(resolve));
    for (let round = 0; round < 3; round++) await after(s, 5);
    expect(sentTo(s)).toEqual(["ops"]);
  });

  it("carries on after a restart", async () => {
    let s = await start();
    await repeating(s);
    await deliver(s);
    await after(s, 5);
    const db = s.db;
    await s.close({ keepDb: true });
    s = await start(db);
    await after(s, 5);
    await after(s, 5);
    expect(sentTo(s)).toEqual(["ops", "boss"]);
  });
});

describe("quiet hours and summaries", () => {
  const quiet = { days: [0, 1, 2, 3, 4, 5, 6], zone: "UTC" };

  it("holds what is not serious and sends one summary after", async () => {
    const s = await start();
    const ops = await hook(s, "ops", {
      quiet: { ...quiet, from: "11:00", to: "13:00" },
    });
    await rule(s, { channelIds: [ops] });
    await deliver(s);
    await deliver(s, {
      title: "disk full",
      context: { hostId: 1, hostName: "web" },
    });
    expect(sentTo(s)).toEqual([]);
    await deliver(s, {
      title: "host key changed",
      severity: "critical",
      context: { hostId: 1 },
    });
    expect(sentTo(s)).toEqual(["ops"]);

    await after(s, 61);
    expect(sentTo(s)).toEqual(["ops", "ops"]);
    expect(lastBody(s).title).toContain("During quiet hours: 2 alerts");
    expect(lastBody(s).message).toContain("web is down (still open)");
  });

  it("sends a daily summary at its time, grouped by host", async () => {
    const s = await start();
    const ops = await hook(s, "ops", {
      summary: {
        every: "daily",
        day: 1,
        time: "18:00",
        zone: "UTC",
        urgent: true,
        sendEmpty: false,
      },
    });
    await rule(s, { channelIds: [ops] });
    await deliver(s);
    await after(s, 60);
    expect(sentTo(s)).toEqual([]);
    await after(s, 6 * 60);
    expect(sentTo(s)).toEqual(["ops"]);
    expect(lastBody(s).title).toBe("Daily summary: 1 alert, 1 still open");
    expect(lastBody(s).message).toContain("web: 1 alert, 1 still open");

    await s.mock.ctx.events.emit("plugin.alerts.problem_resolved", {
      key: "host-status:1",
    });
    await after(s, 24 * 60);
    // Nothing new and nothing open, so nothing is sent.
    expect(sentTo(s)).toEqual(["ops"]);
  });

  it("refuses times that make no sense", async () => {
    const s = await start();
    for (const body of [
      { quiet: { days: [9], from: "25:00", to: "1", zone: "Nowhere" } },
      { summary: { every: "hourly" } },
    ]) {
      const res = await s.request("POST", "/channels", {
        body: {
          name: "x",
          type: "webhook",
          config: { url: "https://hooks.example/x" },
          ...body,
        },
      });
      expect(res.status).toBe(400);
    }
  });
});

const BACK = {
  title: "web is back online",
  severity: "success" as const,
  category: "host-status.online",
  context: { hostId: 1, hostName: "web", resolvesKey: "host-status:1" },
};

describe("a recovery", () => {
  it("goes where the trouble went, once", async () => {
    const s = await start();
    await rule(s, {
      channelIds: [await hook(s, "ops")],
      repeatMinutes: 10,
      repeatCount: 3,
    });
    await deliver(s);
    await deliver(s, BACK);
    expect(sentTo(s)).toEqual(["ops", "ops"]);
    expect(lastBody(s).title).toBe("web is back online");
    await after(s, 30);
    expect(sentTo(s)).toHaveLength(2);
  });

  it("is not pushed for trouble nobody was told about", async () => {
    const s = await start();
    await rule(s, { channelIds: [await hook(s, "ops")] });
    await deliver(s, BACK);
    expect(sentTo(s)).toEqual([]);
    expect((await inbox(s)).items).toHaveLength(1);
  });

  it("arrives even when a maintenance window began in between", async () => {
    const s = await start();
    await rule(s, { channelIds: [await hook(s, "ops")] });
    await deliver(s);
    await s.request("POST", "/maintenance", {
      body: { hostId: 1, minutes: 60 },
    });
    await deliver(s, BACK);
    expect(sentTo(s)).toEqual(["ops", "ops"]);
  });
});

describe("a send that fails", () => {
  /** Answers with each status in turn, then 200. */
  const answering =
    (...statuses: number[]) =>
    () =>
      new Response("no", { status: statuses.shift() ?? 200 });

  const results = async (s: TestServer) =>
    (
      (await inbox(s)).items[0] as unknown as {
        deliveries: { ok: boolean }[];
      }
    ).deliveries;

  it("is tried again after a minute, then five, then thirty", async () => {
    const s = await start(undefined, answering(503, 429, 500, 502));
    await rule(s, { channelIds: [await hook(s, "ops")] });
    await deliver(s);
    expect(sentTo(s)).toHaveLength(1);
    await after(s, 1);
    expect(sentTo(s)).toHaveLength(2);
    await after(s, 4);
    expect(sentTo(s)).toHaveLength(2);
    await after(s, 1);
    expect(sentTo(s)).toHaveLength(3);
    await after(s, 30);
    expect(sentTo(s)).toHaveLength(4);
    await after(s, 120);
    expect(sentTo(s)).toHaveLength(4);
  });

  it("stops once it gets through", async () => {
    const s = await start(undefined, answering(503));
    await rule(s, { channelIds: [await hook(s, "ops")] });
    await deliver(s);
    await after(s, 1);
    await after(s, 60);
    expect(sentTo(s)).toHaveLength(2);
    expect(await results(s)).toEqual([expect.objectContaining({ ok: true })]);
  });

  it("is not tried again when the channel is set up wrong", async () => {
    const s = await start(undefined, answering(404));
    await rule(s, { channelIds: [await hook(s, "ops")] });
    await deliver(s);
    await after(s, 60);
    expect(sentTo(s)).toHaveLength(1);
  });

  it("is dropped once the trouble is over", async () => {
    const s = await start(undefined, answering(503));
    await rule(s, { channelIds: [await hook(s, "ops")] });
    await deliver(s);
    await deliver(s, BACK);
    await after(s, 60);
    // The failed alert, then the recovery. The old one is not sent after it.
    expect(sentTo(s)).toHaveLength(2);
  });

  it("keeps a summary for later", async () => {
    const s = await start(undefined, answering(503));
    await rule(s, {
      channelIds: [
        await hook(s, "ops", {
          summary: { every: "daily", time: "13:00", zone: "UTC" },
        }),
      ],
    });
    await deliver(s);
    await after(s, 60);
    expect(sentTo(s)).toHaveLength(1);
    await after(s, 1);
    expect(sentTo(s)).toHaveLength(2);
    expect(lastBody(s).message).toContain("web is down");
    await after(s, 60);
    expect(sentTo(s)).toHaveLength(2);
  });
});

describe("quiet hours and repeats", () => {
  it("starts repeating after the held alert went out", async () => {
    const s = await start();
    await rule(s, {
      channelIds: [
        await hook(s, "ops", {
          quiet: {
            days: [0, 1, 2, 3, 4, 5, 6],
            from: "11:00",
            to: "14:00",
            zone: "UTC",
          },
        }),
      ],
      repeatMinutes: 30,
      repeatCount: 2,
    });
    await deliver(s);
    await after(s, 60);
    expect(sentTo(s)).toEqual([]);
    await after(s, 61);
    expect(sentTo(s)).toHaveLength(1);
    expect(lastBody(s).title).toBe("web is down");
    await after(s, 29);
    expect(sentTo(s)).toHaveLength(1);
    await after(s, 2);
    expect(lastBody(s).title).toBe("Unread: web is down");
    await after(s, 31);
    await after(s, 60);
    expect(sentTo(s)).toHaveLength(3);
  });
});
