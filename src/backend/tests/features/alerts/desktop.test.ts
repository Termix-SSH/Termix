import { describe, expect, it, vi } from "vitest";
import type { AlertItem } from "../../../../types/alerts/types.js";
import {
  createDesktopAlerts,
  readEvents,
  wantsSystemAlert,
  type DesktopAlertsDeps,
} from "../../../features/alerts/desktop.js";

const NOW = Date.parse("2026-12-23T18:00:00Z");
const ALWAYS = {
  days: [0, 1, 2, 3, 4, 5, 6],
  from: "00:00",
  to: "23:59",
  zone: "UTC",
};

let nextId = 1;
function item(patch: Partial<AlertItem> = {}): AlertItem {
  return {
    id: nextId++,
    source: "alerts",
    category: "disk",
    severity: "warning",
    title: "Disk full",
    body: "web-1",
    readAt: null,
    createdAt: new Date(NOW).toISOString(),
    muted: false,
    context: { hostId: 5 },
    ...patch,
  } as AlertItem;
}

async function* chunks(...parts: string[]) {
  for (const part of parts) yield new TextEncoder().encode(part);
}

const event = (name: string, data: unknown) =>
  `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

function harness(patch: Partial<DesktopAlertsDeps> = {}) {
  const send = vi.fn(async () => ({}));
  const deps: DesktopAlertsDeps = {
    send,
    activeUserId: async () => "u1",
    level: async () => "warning",
    channels: async () => [],
    link: async () => null,
    fetchLinked: vi.fn(),
    localHostId: async () => null,
    now: () => NOW,
    ...patch,
  };
  return { send, alerts: createDesktopAlerts(deps), deps };
}

describe("which alerts the system shows", () => {
  it("follows the popup level, maintenance and quiet hours", () => {
    const quiet = [{ id: 1, quiet: ALWAYS, summary: null }];
    const wants = (
      severity: AlertItem["severity"],
      level: unknown,
      channels = [] as typeof quiet,
      muted = false,
    ) => wantsSystemAlert({ severity, muted }, level, channels, NOW);
    expect(wants("info", undefined)).toBe(false);
    expect(wants("warning", undefined)).toBe(true);
    expect(wants("info", "all")).toBe(true);
    expect(wants("warning", "critical")).toBe(false);
    expect(wants("critical", "off")).toBe(false);
    expect(wants("critical", "warning", [], true)).toBe(false);
    expect(wants("warning", "all", quiet)).toBe(false);
    expect(wants("critical", "all", quiet)).toBe(true);
  });
});

describe("alerts of the desktop's own backend", () => {
  it("shows the active user's once, with the host", async () => {
    const { alerts, send } = harness();
    const alert = item();
    await alerts.published("other", "item", alert);
    await alerts.published("u1", "item", alert);
    await alerts.published("u1", "item", alert);
    expect(send).toHaveBeenCalledExactlyOnceWith("system-notification", {
      origin: "local",
      title: "Disk full",
      body: "web-1",
      severity: "warning",
      hostId: 5,
    });
  });

  it("skips read and muted ones, and clears once all are read", async () => {
    const { alerts, send } = harness();
    await alerts.published("u1", "item", item({ readAt: "now" }));
    await alerts.published("u1", "item", item({ muted: true }));
    await alerts.published("u1", "unread", { count: 2 });
    expect(send).not.toHaveBeenCalled();
    await alerts.published("u1", "unread", { count: 0 });
    expect(send).toHaveBeenCalledWith("system-notification-clear", {
      origin: "local",
    });
  });
});

describe("alerts of the linked server", () => {
  const link = { serverUrl: "https://s.example", sessionToken: "jwt" };

  function server(stream: string[], channels: unknown = []) {
    return vi.fn(async (_link: unknown, path: string) => {
      if (path === "/plugin-api/alerts/stream") {
        return { ok: true, body: chunks(...stream), json: async () => null };
      }
      const value = path.endsWith("/channels")
        ? channels
        : { syncId: "host-sync" };
      return { ok: true, body: null, json: async () => value };
    });
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

  it("shows new ones with this computer's host, once across both", async () => {
    const old = item({ createdAt: "2026-01-01T00:00:00Z", title: "Old" });
    const fresh = item({ title: "Server down" });
    const fetchLinked = server([
      event("unread", { count: 1 }),
      event("item", old),
      event("item", fresh),
      event("unread", { count: 0 }),
    ]);
    const { alerts, send } = harness({
      link: async () => link,
      fetchLinked,
      localHostId: async (syncId) => (syncId === "host-sync" ? 9 : null),
    });
    await alerts.follow();
    await settle();
    expect(send.mock.calls).toEqual([
      [
        "system-notification",
        {
          origin: "linked",
          title: "Server down",
          body: "web-1",
          severity: "warning",
          hostId: 9,
        },
      ],
      ["system-notification-clear", { origin: "linked" }],
    ]);
    // The same trouble, noticed here too.
    await alerts.published("u1", "item", item({ title: "Server down" }));
    expect(send).toHaveBeenCalledTimes(2);
    alerts.close();
  });

  it("keeps the quiet hours set on that server", async () => {
    const { alerts, send } = harness({
      link: async () => link,
      fetchLinked: server(
        [event("item", item())],
        [{ id: 1, enabled: true, quiet: ALWAYS }],
      ),
    });
    await alerts.follow();
    await settle();
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps one stream per link and drops it when unlinked", async () => {
    let current: typeof link | null = link;
    const signals: AbortSignal[] = [];
    const fetchLinked = vi.fn(
      (_link: unknown, _path: string, signal?: AbortSignal) => {
        signals.push(signal!);
        return new Promise<never>(() => {});
      },
    );
    const { alerts } = harness({ link: async () => current, fetchLinked });
    await alerts.follow();
    await alerts.follow();
    expect(fetchLinked).toHaveBeenCalledOnce();
    current = null;
    await alerts.follow();
    expect(signals[0].aborted).toBe(true);
  });
});

describe("reading the event stream", () => {
  it("joins split chunks and survives a bad event", async () => {
    const seen: unknown[] = [];
    await readEvents(
      chunks(
        ": keepalive\n\nevent: item\ndata: {bad\n\nevent: unr",
        'ead\r\ndata: {"count":1}\r\n\r\n',
      ),
      (name, data) => void seen.push([name, data]),
    );
    expect(seen).toEqual([["unread", { count: 1 }]]);
  });
});
