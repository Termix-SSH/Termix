import { describe, expect, it, vi } from "vitest";
import { createAlertsStore } from "@/features/alerts/store";
import { shouldPopUp } from "@/features/alerts/popups";
import { createUserEventsClient } from "@/api/user-events";
import {
  configFrom,
  draftFrom,
  parseHeaders,
  EMPTY,
} from "@/features/alerts/channel-config";
import { CHANNEL_FORMS } from "@/features/alerts/channel-fields";
import {
  CHANNEL_TYPES,
  type AlertItem,
} from "../../../../types/alerts/types.js";

function item(id: number, severity: AlertItem["severity"]): AlertItem {
  return {
    id,
    source: "docker",
    category: "docker",
    severity,
    title: `alert ${id}`,
    body: null,
    link: null,
    context: null,
    deliveries: null,
    readAt: null,
    createdAt: new Date().toISOString(),
  };
}

/** A response whose body streams the given chunks, then stays open. */
function streaming(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
    },
  });
  return new Response(body, {
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("createAlertsStore", () => {
  it("follows the unread count and hands on each alert once as new", async () => {
    const first = item(7, "critical");
    const topics: string[][] = [];
    const store = createAlertsStore({
      events: createUserEventsClient({
        connect: async (asked) => {
          topics.push(asked);
          return streaming([
            'event: unread\ndata: {"count":3}\n\n',
            `event: item\ndata: ${JSON.stringify(first)}\n\n`,
            `event: item\ndata: ${JSON.stringify({ ...first, deliveries: [] })}\n\n`,
          ]);
        },
      }),
      loadUnread: async () => 0,
    });
    const seen: Array<[number, boolean]> = [];
    store.onItem((alert, isNew) => seen.push([alert.id, isNew]));

    store.start();
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    store.stop();

    expect(store.unread()).toBe(3);
    expect(seen).toEqual([
      [7, true],
      [7, false],
    ]);
    expect(store.version()).toBe(2);
    expect(topics[0]).toEqual(["alerts"]);
  });

  it("falls back to the count route while the stream is down", async () => {
    const loadUnread = vi.fn(async () => 5);
    const store = createAlertsStore({
      events: createUserEventsClient({
        connect: async () => new Response("", { status: 503 }),
        retryMs: 10_000,
      }),
      loadUnread,
    });
    store.start();
    await vi.waitFor(() => expect(store.unread()).toBe(5));
    store.stop();
  });
});

describe("changes made somewhere else", () => {
  const storeFed = (events: string[]) =>
    createAlertsStore({
      events: createUserEventsClient({
        connect: async () => streaming(events),
      }),
      loadUnread: async () => 0,
    });

  it("hands read and deleted ids to the open lists", async () => {
    const store = storeFed([
      'event: read\ndata: {"ids":[4],"read":true}\n\n',
      'event: read\ndata: {"ids":"all","read":false}\n\n',
      'event: removed\ndata: {"ids":[2,3]}\n\n',
    ]);
    const read: unknown[] = [];
    const removed: number[][] = [];
    store.onRead((ids, value) => read.push([ids, value]));
    store.onRemoved((ids) => removed.push(ids));

    store.start();
    await vi.waitFor(() => expect(removed).toEqual([[2, 3]]));
    store.stop();

    expect(read).toEqual([
      [[4], true],
      ["all", false],
    ]);
  });

  it("treats an alert as new once its maintenance window lets it out", async () => {
    const held = { ...item(9, "critical"), muted: true };
    const store = storeFed([
      `event: item\ndata: ${JSON.stringify(held)}\n\n`,
      `event: item\ndata: ${JSON.stringify({ ...held, muted: false })}\n\n`,
    ]);
    const seen: Array<[boolean, boolean]> = [];
    store.onItem((alert, isNew) => seen.push([!!alert.muted, isNew]));

    store.start();
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    store.stop();

    expect(seen).toEqual([
      [true, true],
      [false, true],
    ]);
  });

  it("loads again when alerts are unread once more", () => {
    const store = storeFed([]);
    store.markedRead([1], true);
    expect(store.version()).toBe(0);
    store.markedRead([1], false);
    expect(store.version()).toBe(1);
  });
});

describe("popups", () => {
  it("follows the user's level", () => {
    expect(shouldPopUp(item(1, "info"), "all")).toBe(true);
    expect(shouldPopUp(item(1, "info"), "warning")).toBe(false);
    expect(shouldPopUp(item(1, "warning"), "warning")).toBe(true);
    expect(shouldPopUp(item(1, "warning"), "critical")).toBe(false);
    expect(shouldPopUp(item(1, "critical"), "critical")).toBe(true);
    expect(shouldPopUp(item(1, "critical"), "off")).toBe(false);
  });
});

describe("channel config", () => {
  it("reads headers one per line", () => {
    expect(
      parseHeaders("Authorization: Bearer x\nbad line\nX-Id:  7 "),
    ).toEqual({ Authorization: "Bearer x", "X-Id": "7" });
  });

  it("builds only the fields each type uses", () => {
    expect(
      configFrom({
        ...EMPTY,
        type: "webhook",
        url: " https://a.example ",
        headers: "A: b",
        allowPrivateNetwork: true,
      }),
    ).toEqual({
      url: "https://a.example",
      method: "POST",
      headers: { A: "b" },
      allowPrivateNetwork: true,
    });
    expect(
      configFrom({ ...EMPTY, type: "email", to: "ops@example.com" }),
    ).toEqual({ to: "ops@example.com" });
    expect(
      configFrom({
        ...EMPTY,
        type: "discord",
        url: "https://discord.com/api/webhooks/1",
        allowPrivateNetwork: true,
      }),
    ).toEqual({ url: "https://discord.com/api/webhooks/1" });
  });

  it.each(CHANNEL_TYPES.filter((type) => type !== "mobile"))(
    "gives %s the same config back after a load",
    (type) => {
      const config: Record<string, unknown> = Object.fromEntries(
        CHANNEL_FORMS[type].fields.map(({ key, configKey }) => [
          configKey ?? key,
          key === "headers" ? { A: "b" } : `value of ${key}`,
        ]),
      );
      if (type === "webhook") config.method = "PUT";
      if (CHANNEL_FORMS[type].privateNetwork) config.allowPrivateNetwork = true;
      const channel = { id: 1, name: "n", type, enabled: true, config };
      expect(
        configFrom(
          draftFrom({ ...channel, createdAt: "", usable: true } as never),
        ),
      ).toEqual(config);
    },
  );
});
