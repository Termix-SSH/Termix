import { createUserEventsClient } from "@/api/user-events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mergeTunnelStatuses,
  setTunnelsApi,
  subscribeTunnelStatuses,
} from "@/features/tunnels/api";
import { parseServerSentEvents } from "@/lib/server-events";

afterEach(() => {
  setTunnelsApi(null);
});

describe("mergeTunnelStatuses", () => {
  it("keeps local state when a remote tunnel with the same name differs", () => {
    // Controls always target the local backend, so its view wins.
    expect(
      mergeTunnelStatuses(
        { shared: { connected: true, status: "connected" } },
        {
          shared: { connected: false, status: "disconnected" },
          remoteOnly: { connected: true, status: "connected" },
        },
      ),
    ).toEqual({
      shared: { connected: true, status: "connected" },
      remoteOnly: { connected: true, status: "connected" },
    });
  });
});

describe("parseServerSentEvents", () => {
  it("splits complete events and hands back a partial one", () => {
    const events: Array<{ event: string; data: string }> = [];
    const rest = parseServerSentEvents(
      ': keepalive\n\nevent: statuses\ndata: {"a":1}\n\nevent: stat',
      (event) => events.push(event),
    );
    expect(events).toEqual([{ event: "statuses", data: '{"a":1}' }]);
    expect(rest).toBe("event: stat");
  });
});

function streamOf(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
    },
  });
  return { ok: true, body } as unknown as Response;
}

describe("subscribeTunnelStatuses", () => {
  it("uses the app's one event stream and opens none of its own", async () => {
    const connect = vi.fn(async (_topics: string[], init: RequestInit) => {
      const event = new TextEncoder().encode(
        `event: tunnel-statuses\ndata: ${JSON.stringify({ t: { connected: true, status: "connected" } })}\n\n`,
      );
      return {
        ok: true,
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(event);
            init.signal!.addEventListener("abort", () => controller.close());
          },
        }),
      } as unknown as Response;
    });
    const stream = vi.fn();
    const events = createUserEventsClient({ connect });
    setTunnelsApi({} as never, { stream, events });

    const first = vi.fn();
    const stopFirst = subscribeTunnelStatuses(first);
    const statuses = { t: { connected: true, status: "connected" } };
    await vi.waitFor(() => expect(first).toHaveBeenCalledWith(statuses));
    // Whoever subscribes later has the list right away, without a request.
    const second = vi.fn();
    const stopSecond = subscribeTunnelStatuses(second);
    expect(second).toHaveBeenCalledWith(statuses);

    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect.mock.calls[0][0]).toEqual(["tunnels"]);
    expect(stream).not.toHaveBeenCalled();
    stopFirst();
    stopSecond();
    events.stop();
    setTunnelsApi(null);
  });

  it("streams statuses from the plugin's event stream and merges remote ones", async () => {
    setTunnelsApi({
      defaults: { baseURL: "http://localhost:30001" },
    } as never);
    const fetchImpl = vi.fn(async (_url: string) =>
      streamOf([
        `event: statuses\ndata: ${JSON.stringify({ shared: { connected: true, status: "connected" } })}\n\n`,
      ]),
    );
    const onStatuses = vi.fn();

    const stop = subscribeTunnelStatuses(onStatuses, undefined, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      fetchRemote: async () => ({
        shared: { connected: false, status: "disconnected" },
        remoteOnly: { connected: true, status: "connected" },
      }),
    });

    await vi.waitFor(() =>
      expect(onStatuses).toHaveBeenLastCalledWith({
        shared: { connected: true, status: "connected" },
        remoteOnly: { connected: true, status: "connected" },
      }),
    );
    expect(fetchImpl.mock.calls[0][0]).toBe(
      "http://localhost:30001/plugin-api/tunnels/status/stream",
    );
    stop();
  });

  it("falls back to polling the status route when there is no stream url", async () => {
    const get = vi.fn(async () => ({
      data: { t: { connected: true, status: "connected" } },
    }));
    setTunnelsApi({ get } as never);
    const onStatuses = vi.fn();

    const stop = subscribeTunnelStatuses(onStatuses);
    await vi.waitFor(() =>
      expect(onStatuses).toHaveBeenCalledWith({
        t: { connected: true, status: "connected" },
      }),
    );
    expect(get).toHaveBeenCalledWith("/status");
    stop();
  });

  it("polls the status route while a buffering proxy holds the stream back", async () => {
    setTunnelsApi({
      defaults: { baseURL: "http://localhost:30001" },
    } as never);
    const fetchImpl = vi.fn(
      async () =>
        ({
          ok: true,
          body: new ReadableStream<Uint8Array>({ start() {} }),
        }) as unknown as Response,
    );
    const onStatuses = vi.fn();
    const stop = subscribeTunnelStatuses(onStatuses, undefined, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      fetchLocal: async () => ({ t: { connected: true, status: "connected" } }),
      pollIntervalMs: 10,
    });
    await vi.waitFor(() =>
      expect(onStatuses).toHaveBeenCalledWith({
        t: { connected: true, status: "connected" },
      }),
    );
    stop();
  });

  it("does not ask the status route when the stream answers", async () => {
    setTunnelsApi({
      defaults: { baseURL: "http://localhost:30001" },
    } as never);
    const fetchLocal = vi.fn(async () => ({}));
    const onStatuses = vi.fn();
    const event = new TextEncoder().encode("event: statuses\ndata: {}\n\n");
    const stop = subscribeTunnelStatuses(onStatuses, undefined, {
      fetchImpl: (async () => ({
        ok: true,
        body: new ReadableStream<Uint8Array>({
          start: (controller) => controller.enqueue(event),
        }),
      })) as unknown as typeof fetch,
      fetchLocal,
      pollIntervalMs: 20,
    });
    await vi.waitFor(() => expect(onStatuses).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 60));
    expect(fetchLocal).not.toHaveBeenCalled();
    stop();
  });
});
