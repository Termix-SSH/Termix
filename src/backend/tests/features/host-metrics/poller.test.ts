import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeContext } from "../../../plugins/sdk/testing.js";
import { pluginEvents } from "../../../plugins/events.js";
import { getActor, runAsActor } from "../../../plugins/actor.js";
import type { MetricsHost } from "../../../features/host-metrics/helpers.js";

const collectMetrics = vi.fn();
vi.mock(
  "../../../features/host-metrics/collect.js",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    collectMetrics: (...args: unknown[]) => collectMetrics(...args),
  }),
);

const { MetricsPoller, POLL_TURN_MS, TOPIC_SNAPSHOT, TOPIC_STATUS } =
  await import("../../../features/host-metrics/poller.js");
const { createMetricsState } =
  await import("../../../features/host-metrics/state.js");
const { SavedUpdates } =
  await import("../../../features/host-metrics/widgets/updates.js");
const { createLogger } = await import("../../../features/shared/logger.js");

const sample = {
  cpu: { percent: 10, cores: 2, load: null },
  memory: { percent: 20, usedGiB: 1, totalGiB: 4 },
  disk: { percent: 30, filesystems: [] },
  network: { interfaces: [{ rxBytes: "100", txBytes: "200" }] },
};

function host(id: number): MetricsHost {
  return {
    id,
    userId: "user-1",
    ip: `10.0.0.${id}`,
    port: 22,
    username: "root",
    authType: "password",
    password: "pw",
    connectionType: "ssh",
  } as MetricsHost;
}

function setup(hostIds = [7], sessions: unknown = {}, authType = "password") {
  const fake = createFakeContext({
    pluginId: "host-metrics",
    actor: "user-1",
    sshHosts: hostIds.map((id) => ({ ...host(id), authType })),
    hostStatuses: Object.fromEntries(
      hostIds.map((id) => [
        id,
        { status: "online" as const, lastChecked: "now" },
      ]),
    ),
  });
  const samples: unknown[] = [];
  const timers: Array<{ ms: number; fn: () => void; stopped: boolean }> = [];
  const state = createMetricsState();
  const updates = new SavedUpdates(fake.ctx.kv);
  const poller = new MetricsPoller({
    ctx: fake.ctx,
    log: createLogger(fake.ctx.log),
    repository: {
      recordSample: async (input: unknown) => {
        samples.push(input);
      },
      forgetHost: () => {},
    } as never,
    updates,
    ssh: fake.ctx.ssh,
    state,
    sessions: sessions as never,
    collectors: {} as never,
    every: (ms, _jitter, fn) => {
      const timer = { ms, fn, stopped: false };
      timers.push(timer);
      return () => {
        timer.stopped = true;
      };
    },
  });
  return { fake, poller, state, samples, timers, updates };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

beforeEach(() => {
  collectMetrics.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("MetricsPoller", () => {
  it("records swap percentage with the regular history sample", async () => {
    collectMetrics.mockResolvedValue({
      ...sample,
      swap: { totalBytes: 1024, freeBytes: 768, usedBytes: 256, percent: 25 },
    });
    const { poller, samples } = setup();
    poller.registerViewer(7, "viewer-swap", "user-1");
    await flush();
    expect(samples).toEqual([expect.objectContaining({ swapPercent: 25 })]);
    poller.dispose();
  });

  it("checks a host's status as its owner before the first sample", async () => {
    collectMetrics.mockResolvedValue(sample);
    const { fake, poller, samples } = setup();
    const status = fake.ctx.hosts.status;
    vi.spyOn(status, "get").mockResolvedValue(null);
    const check = vi
      .spyOn(status, "check")
      .mockResolvedValue({ status: "online", lastChecked: "now" } as never);
    const asUser = vi.spyOn(fake.ctx, "asUser");
    poller.registerViewer(7, "viewer-owner", "user-1");
    await flush();
    expect(asUser).toHaveBeenCalledWith("user-1", expect.any(Function));
    expect(check).toHaveBeenCalledWith(7);
    expect(samples).toHaveLength(1);
    poller.dispose();
  });

  it("polls outside the request that registered the viewer", async () => {
    const seen: Array<string | undefined> = [];
    collectMetrics.mockImplementation(async () => {
      seen.push(getActor());
      return sample;
    });
    const { poller, timers } = setup();

    runAsActor("user-1", "request", () =>
      poller.registerViewer(7, "viewer-a", "user-1"),
    );
    await flush();
    timers[0]?.fn();
    await flush();

    expect(seen).toEqual([undefined, undefined]);
  });

  // Issue 2213: everything after the first visit failed, because polls kept
  // the actor of whoever's request had started host metrics.
  it("starts polling for a later visit, whoever's request started it", async () => {
    const seen: Array<string | undefined> = [];
    collectMetrics.mockImplementation(async (_deps, polled) => {
      seen.push(getActor());
      return { ...sample, host: polled.id };
    });
    const { fake, poller } = runAsActor(
      "user-1",
      "request",
      () => setup([7, 8]),
      "session-that-ends",
      { apiKeyId: "key-1", apiKeyScopes: [] },
    );
    const users: Array<[string, unknown]> = [];
    const asUser = fake.ctx.asUser;
    fake.ctx.asUser = (async (userId: string, fn: () => Promise<unknown>) => {
      // What the real one starts from: no actor, so it always switches.
      users.push([userId, getActor()]);
      return asUser(userId, fn);
    }) as typeof asUser;

    runAsActor("user-1", "request", () =>
      poller.registerViewer(7, "tab-1", "user-1"),
    );
    await flush();
    poller.unregisterViewer(7, "tab-1", "user-1");
    expect(poller.isPolling(7)).toBe(false);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 3 * 60 * 60_000);
    runAsActor("user-2", "request", () => {
      poller.registerViewer(7, "tab-2", "user-2");
      poller.registerViewer(8, "tab-3", "user-2");
    });
    await flush();

    expect(poller.isPolling(7)).toBe(true);
    expect(poller.isPolling(8)).toBe(true);
    expect(poller.getMetrics(8)?.data).toMatchObject({ host: 8 });
    expect(seen).toEqual([undefined, undefined, undefined]);
    expect(users.map(([, actor]) => actor)).toEqual(users.map(() => undefined));
    expect(users.map(([userId]) => userId)).toContain("user-2");
    poller.dispose();
  });

  it("polls from the first viewer and reports a working login", async () => {
    collectMetrics.mockResolvedValue(sample);
    const { fake, poller, samples, timers } = setup();

    poller.registerViewer(7, "viewer-a", "user-1");
    await flush();

    expect(collectMetrics).toHaveBeenCalledOnce();
    expect(poller.getMetrics(7)?.data).toEqual(sample);
    expect(fake.statusReports).toEqual([{ hostId: 7, ok: true }]);
    expect(samples).toEqual([
      expect.objectContaining({
        hostId: 7,
        cpuPercent: 10,
        netRxBytes: 100,
        netTxBytes: 200,
      }),
    ]);
    expect(fake.emitted.map((event) => event.topic)).toEqual([
      TOPIC_STATUS,
      TOPIC_SNAPSHOT,
    ]);
    expect(fake.emitted[0].payload).toMatchObject({
      hostId: 7,
      state: "collecting",
      previous: null,
    });
    const job = timers[0];
    expect(job?.ms).toBe(30_000);
  });

  it("lists the samples it holds without starting anything", async () => {
    collectMetrics.mockResolvedValue(sample);
    const { poller } = setup();
    expect(poller.latestSamples()).toEqual([]);

    poller.registerViewer(7, "viewer-a", "user-1");
    await flush();

    expect(poller.latestSamples()).toEqual([
      expect.objectContaining({ hostId: 7, data: sample }),
    ]);
  });

  it("polls a host without background auth through the tab's session", async () => {
    collectMetrics.mockResolvedValue(sample);
    const sessions = {
      get: (key: string) =>
        key === "user-1:7" ? { isConnected: true } : undefined,
    };
    const { poller } = setup([7], sessions, "opkssh");

    poller.registerViewer(7, "viewer-a", "user-1");
    await flush();

    expect(collectMetrics).toHaveBeenCalledOnce();
    expect(poller.getMetrics(7)?.data).toEqual(sample);
  });

  it("does not poll a host without background auth or a session", async () => {
    const { poller } = setup([7], { get: () => undefined }, "opkssh");

    poller.registerViewer(7, "viewer-a", "user-1");
    await flush();

    expect(collectMetrics).not.toHaveBeenCalled();
  });

  it("never tries a host with no saved password, so nothing loops", async () => {
    const { poller, timers, samples } = setup([7], { get: () => undefined });
    const resolve = poller.resolve.bind(poller);
    vi.spyOn(poller, "resolve").mockImplementation(async (...args) => ({
      ...(await resolve(...args))!,
      password: undefined,
    }));

    poller.registerViewer(7, "viewer-a", "user-1");
    await flush();

    expect(collectMetrics).not.toHaveBeenCalled();
    expect(samples).toEqual([]);
    expect(timers.filter((timer) => !timer.stopped)).toEqual([]);
  });

  it("uses the host's own interval over the admin one", async () => {
    collectMetrics.mockResolvedValue(sample);
    const { fake, poller, timers } = setup();
    await fake.ctx.settings.set("metricsInterval", 60);
    await fake.ctx.settings.setHost(7, "metricsInterval", 15);

    poller.registerViewer(7, "viewer-a", "user-1");
    await flush();

    expect(timers[0]?.ms).toBe(15_000);
  });

  it("waits for a host core sees as offline", async () => {
    collectMetrics.mockResolvedValue(sample);
    const { fake, poller } = setup();
    fake.hostStatuses.set(7, { status: "offline", lastChecked: "now" });

    poller.registerViewer(7, "viewer-a", "user-1");
    await flush();
    expect(collectMetrics).not.toHaveBeenCalled();

    // Core's check comes back: the first sample runs.
    fake.hostStatuses.set(7, { status: "online", lastChecked: "now" });
    poller.hostStatusChanged(7, "online");
    await flush();
    expect(collectMetrics).toHaveBeenCalledOnce();
  });

  it("says why collection stopped without touching the status", async () => {
    collectMetrics.mockRejectedValue(
      new Error("All configured authentication methods failed"),
    );
    const { fake, poller } = setup();

    poller.registerViewer(7, "viewer-a", "user-1");
    await flush();

    expect(fake.statusReports).toEqual([]);
    expect(fake.emitted.at(-1)?.payload).toMatchObject({
      state: "auth_failed",
    });
  });

  it("does not report a login for a connection that timed out", async () => {
    collectMetrics.mockRejectedValue(new Error("Timed out while waiting"));
    const { fake, poller } = setup();

    poller.registerViewer(7, "viewer-a", "user-1");
    await flush();

    expect(fake.statusReports).toEqual([]);
    expect(fake.emitted.at(-1)?.payload).toMatchObject({
      state: "unreachable",
    });
  });

  it("marks a changed host key", async () => {
    collectMetrics.mockRejectedValue(new Error("Host key changed"));
    const { fake, poller, state } = setup();
    const logged = vi.spyOn(fake.ctx.log, "error");

    poller.registerViewer(7, "viewer-a", "user-1");
    await flush();

    expect(fake.statusReports).toEqual([]);
    expect(state.authFailures.shouldSkip(7)).toBe(true);
    expect(logged).toHaveBeenCalled();
    poller.hostKeyAccepted(7);
    expect(state.authFailures.shouldSkip(7)).toBe(false);
  });

  it("samples right away once a first host key is trusted", async () => {
    collectMetrics.mockRejectedValueOnce(
      new Error("This host's key is not trusted yet"),
    );
    const { fake, poller } = setup();
    const logged = vi.spyOn(fake.ctx.log, "error");
    poller.registerViewer(7, "viewer-a", "user-1");
    await flush();
    expect(poller.getMetrics(7)).toBeUndefined();
    // Waiting for trust is expected, not a server error.
    expect(logged).not.toHaveBeenCalled();
    collectMetrics.mockResolvedValueOnce(sample);
    poller.hostKeyAccepted(7);
    await flush();
    expect(poller.getMetrics(7)?.data).toEqual(sample);
    poller.dispose();
  });

  it("takes a fresh sample when the viewer reconnects", async () => {
    const { poller } = setup();
    collectMetrics.mockResolvedValueOnce(sample).mockResolvedValueOnce({
      ...sample,
      cpu: { ...sample.cpu, cores: 4 },
    });
    poller.registerViewer(7, "first", "user-1");
    await flush();
    poller.unregisterViewer(7, "first");
    poller.registerViewer(7, "second", "user-1");
    expect(poller.getMetrics(7)).toBeUndefined();
    await flush();
    expect(poller.getMetrics(7)?.data.cpu.cores).toBe(4);
    poller.dispose();
  });

  it("restarts a paused poll when a viewer reconnects before its old heartbeat expires", async () => {
    collectMetrics.mockResolvedValue(sample);
    const { poller } = setup();
    poller.registerViewer(7, "old", "user-1");
    await flush();
    poller.pause(7);
    poller.registerViewer(7, "new", "user-1");
    await flush();
    expect(collectMetrics).toHaveBeenCalledTimes(2);
    poller.dispose();
  });

  it("stops with the last viewer", async () => {
    collectMetrics.mockResolvedValue(sample);
    const { poller, timers } = setup();

    poller.registerViewer(7, "a", "user-1");
    poller.registerViewer(7, "b", "user-1");
    await flush();
    const job = timers[0]!;

    poller.unregisterViewer(7, "a");
    expect(job.stopped).toBe(false);
    poller.unregisterViewer(7, "b");
    expect(job.stopped).toBe(true);
    expect(poller.isPolling(7)).toBe(false);
  });

  it("drops viewers that stop sending heartbeats", async () => {
    collectMetrics.mockResolvedValue(sample);
    const { poller } = setup();
    poller.registerViewer(7, "a", "user-1");
    await flush();

    poller.cleanupInactiveViewers(Date.now() + 121_000);
    expect(poller.hasViewers(7)).toBe(false);
  });

  it("saves nothing when the host is deleted during a read", async () => {
    let finish = (_value: typeof sample) => {};
    collectMetrics.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { poller, samples } = setup();
    poller.registerViewer(7, "a", "user-1");
    await flush();
    expect(collectMetrics).toHaveBeenCalledOnce();
    poller.hostDeleted(7);
    finish(sample);
    await flush();
    expect(samples).toEqual([]);
    expect(poller.getMetrics(7)).toBeUndefined();
    poller.dispose();
  });

  it("skips a host with metrics turned off", async () => {
    const { fake, poller } = setup();
    await fake.ctx.settings.setHost(7, "metricsEnabled", false);

    poller.registerViewer(7, "a", "user-1");
    await flush();

    expect(poller.isPolling(7)).toBe(false);
    expect(collectMetrics).not.toHaveBeenCalled();
  });

  it("grows poll concurrency with the number of polled hosts", async () => {
    collectMetrics.mockResolvedValue(sample);
    const ids = Array.from({ length: 200 }, (_, index) => index + 1);
    const { poller, state } = setup(ids);
    expect(state.metricsLimiter.limit).toBe(5);

    for (const id of ids) poller.registerViewer(id, `v${id}`, "user-1");
    await flush();

    expect(state.metricsLimiter.limit).toBe(10);
  });

  it("polls the other hosts while some hang, and a hanging one only once", async () => {
    vi.useFakeTimers();
    const hanging = 5;
    const ids = Array.from({ length: 20 }, (_, index) => index + 1);
    const polls = new Map<number, number>();
    collectMetrics.mockImplementation(async (_deps, { id }: MetricsHost) => {
      polls.set(id, (polls.get(id) ?? 0) + 1);
      return id <= hanging ? new Promise(() => {}) : sample;
    });
    const { poller, timers } = setup(ids);
    for (const id of ids) poller.registerViewer(id, `v${id}`, "user-1");

    await vi.advanceTimersByTimeAsync(POLL_TURN_MS - 1000);
    expect(poller.latestSamples()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(POLL_TURN_MS * hanging);
    expect(poller.latestSamples()).toHaveLength(ids.length - hanging);

    for (const timer of timers) timer.fn();
    await vi.advanceTimersByTimeAsync(POLL_TURN_MS);
    expect(polls.get(1)).toBe(1);
    expect(polls.get(20)).toBe(2);
    poller.dispose();
  });

  it("drops a pooled connection when a host changes", async () => {
    collectMetrics.mockResolvedValue(sample);
    const { fake, poller } = setup();
    poller.registerViewer(7, "a", "user-1");
    await flush();

    await poller.hostUpdated(7);
    expect(fake.droppedPools).toEqual([{ pool: "stats", hostId: 7 }]);
    expect(poller.isPolling(7)).toBe(true);
  });

  it("tries again with a new login after the old one was refused", async () => {
    collectMetrics.mockResolvedValue(sample);
    const { poller, state } = setup();
    for (let i = 0; i < 3; i++) state.authFailures.recordFailure(7, "AUTH");
    expect(state.authFailures.shouldSkip(7)).toBe(true);

    await poller.hostUpdated(7);
    expect(state.authFailures.shouldSkip(7)).toBe(false);
  });

  it("forgets a deleted host", async () => {
    collectMetrics.mockResolvedValue(sample);
    const { poller } = setup();
    poller.registerViewer(7, "a", "user-1");
    await flush();

    poller.hostDeleted(7);
    expect(poller.isPolling(7)).toBe(false);
    expect(poller.getMetrics(7)).toBeUndefined();
    expect(poller.hasViewers(7)).toBe(false);
  });

  describe("what viewers show", () => {
    const needsOf = (call: number) => collectMetrics.mock.calls[call][3];

    it("reads the cards of all viewers together", async () => {
      collectMetrics.mockResolvedValue(sample);
      const { poller, timers } = setup();
      poller.registerViewer(7, "a", "user-1", new Set(["ports"]));
      poller.registerViewer(7, "b", "user-1", new Set(["gpu"]));
      await flush();
      expect(collectMetrics).toHaveBeenCalledOnce();
      expect(needsOf(0)).toEqual(new Set(["ports", "gpu"]));

      poller.unregisterViewer(7, "a", "user-1");
      timers[0].fn();
      await flush();
      expect(needsOf(1)).toEqual(new Set(["gpu"]));
      poller.dispose();
    });

    it("reads everything for a viewer that does not say, or a plugin", async () => {
      collectMetrics.mockResolvedValue(sample);
      const { poller } = setup();
      poller.registerViewer(7, "a", "user-1", new Set());
      expect(poller.needsFor(7)).toEqual(new Set());
      const leave = pluginEvents.on(TOPIC_SNAPSHOT, () => {});
      expect(poller.needsFor(7)).toBeNull();
      leave();
      poller.registerViewer(7, "phone", "user-1");
      expect(poller.needsFor(7)).toBeNull();
      await flush();
      poller.dispose();
    });

    it("polls at once when a viewer shows more, and only then", async () => {
      collectMetrics.mockResolvedValue(sample);
      const { poller } = setup();
      poller.registerViewer(7, "a", "user-1", new Set(["ports"]));
      await flush();
      poller.updateHeartbeat("a", "user-1", new Set(["ports"]));
      poller.updateHeartbeat("a", "user-1");
      poller.registerViewer(7, "b", "user-1", new Set());
      await flush();
      expect(collectMetrics).toHaveBeenCalledTimes(1);

      poller.updateHeartbeat("a", "user-1", new Set(["ports", "gpu"]));
      await flush();
      expect(collectMetrics).toHaveBeenCalledTimes(2);
      poller.registerViewer(7, "c", "user-1", new Set(["firewall"]));
      await flush();
      expect(collectMetrics).toHaveBeenCalledTimes(3);
      expect(needsOf(2)).toEqual(new Set(["ports", "gpu", "firewall"]));
      poller.dispose();
    });

    it("polls once more when a card is added during a poll", async () => {
      let finish = (_value: unknown) => {};
      collectMetrics.mockImplementationOnce(
        () => new Promise((resolve) => (finish = resolve)),
      );
      collectMetrics.mockResolvedValue(sample);
      const { poller } = setup();
      poller.registerViewer(7, "a", "user-1", new Set());
      await flush();
      poller.updateHeartbeat("a", "user-1", new Set(["gpu"]));
      await flush();
      finish(sample);
      await flush();
      expect(collectMetrics).toHaveBeenCalledTimes(2);
      expect(needsOf(1)).toEqual(new Set(["gpu"]));
      poller.dispose();
    });

    it("does not repeat a poll that is skipped after a failed login", async () => {
      collectMetrics.mockRejectedValue(new Error("Host key changed"));
      const { poller } = setup();
      const real = poller.poll.bind(poller);
      let calls = 0;
      vi.spyOn(poller, "poll").mockImplementation((h) => {
        // Without this a poll that repeats itself would never let go.
        if (++calls > 20) poller.pause(7);
        return real(h);
      });
      poller.registerViewer(7, "tab", "user-1", new Set(["ports"]));
      await flush();
      calls = 0;
      poller.updateHeartbeat("tab", "user-1", new Set(["ports", "gpu"]));
      await flush();
      expect(calls).toBe(1);
      poller.dispose();
    });

    it("does not repeat a poll that failed", async () => {
      collectMetrics.mockRejectedValue(new Error("Timed out while waiting"));
      const { poller } = setup();
      poller.registerViewer(7, "a", "user-1", new Set(["gpu"]));
      await flush();
      expect(collectMetrics).toHaveBeenCalledOnce();
      poller.dispose();
    });
  });

  describe("the update check", () => {
    const status = {
      pending: 2,
      security: 1,
      rebootNeeded: true,
      checkedAt: "2026-12-23T10:00:00.000Z",
    };

    it("follows the first quick sample and is kept", async () => {
      const { fake, poller, state, updates } = setup();
      collectMetrics.mockImplementation(async () => {
        const facts = state.facts.get(7);
        if (!facts.answered) {
          facts.answered = true;
          return sample;
        }
        facts.at.updates = Date.now();
        return { ...sample, updates: status };
      });
      const after = vi
        .spyOn(fake.ctx.schedule, "after")
        .mockImplementation((_ms, fn) => {
          setTimeout(fn, 1);
          return () => {};
        });
      poller.registerViewer(7, "a", "user-1", new Set(["updates"]));
      await flush();
      await flush();
      expect(after).toHaveBeenCalledOnce();
      expect(collectMetrics).toHaveBeenCalledTimes(2);
      expect((await updates.all()).get(7)).toEqual(status);

      poller.hostDeleted(7);
      await flush();
      expect((await updates.all()).has(7)).toBe(false);
      poller.dispose();
    });

    it("uses the saved one after a restart of Termix", async () => {
      collectMetrics.mockResolvedValue(sample);
      const { poller, state, updates } = setup();
      await updates.set(7, status);
      poller.registerViewer(7, "a", "user-1", new Set(["updates"]));
      await flush();
      expect(state.facts.get(7)).toMatchObject({
        values: { updates: status },
        at: { updates: Date.parse(status.checkedAt) },
      });
      poller.dispose();
    });
  });
});
