import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Host } from "@/types/ui-types";

const m = vi.hoisted(() => ({
  rows: [] as object[],
  fail: false,
  offline: new Set<number>(),
}));
vi.mock("@/lib/plugin-transport", () => ({
  createPluginApi: () => ({
    get: async () => {
      if (m.fail) throw new Error("offline");
      return { data: m.rows };
    },
  }),
}));
vi.mock("@/lib/server-status", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getLiveHostStatus: (id: number) => (m.offline.has(id) ? "offline" : "online"),
}));

import { HostUpdateWatch } from "@/hosts/HostUpdateWatch";
import { registerHostStats } from "@/hosts/host-stats";
import { updateText } from "@/hosts/update-text";

const host = (id: number) =>
  ({
    id: String(id),
    name: `h${id}`,
    ip: "10.0.0.1",
    enableSsh: true,
  }) as unknown as Host;
const status = (pending: number | null, extra = {}) => ({
  pending,
  security: null,
  rebootNeeded: false,
  checkedAt: "",
  ...extra,
});

const watching = new Map<number, readonly string[] | undefined>();
let unregister: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  m.rows = [];
  m.fail = false;
  m.offline.clear();
  watching.clear();
  unregister = registerHostStats({
    watch: (id, _listener, needs) => {
      watching.set(id, needs);
      return () => watching.delete(id);
    },
    get: () => null,
  });
});
afterEach(() => {
  cleanup();
  unregister();
  vi.useRealTimers();
});

const settle = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

describe("updateText", () => {
  const t = (key: string, options?: Record<string, unknown>) =>
    options ? `${key}:${options.count}` : key;

  it("says what waits, and nothing when the check has no answer", () => {
    expect(updateText(t, null)).toBeNull();
    expect(updateText(t, status(null))).toBeNull();
    expect(updateText(t, status(0))).toBe("hostsPage.upToDate");
    expect(updateText(t, status(4, { security: 0 }))).toBe(
      "hostsPage.updatesWaiting:4",
    );
    expect(updateText(t, status(4, { security: 2, rebootNeeded: true }))).toBe(
      "hostsPage.updatesWaiting:4 | hostsPage.securityUpdates:2 | hostsPage.restartNeeded",
    );
    expect(updateText(t, status(0, { rebootNeeded: true }))).toBe(
      "hostsPage.restartNeeded",
    );
  });
});

describe("HostUpdateWatch", () => {
  it("asks unchecked online hosts a few at a time", async () => {
    m.rows = [{ hostId: 1, ...status(3) }];
    m.offline.add(2);
    const onChange = vi.fn();
    const hosts = Array.from({ length: 10 }, (_, i) => host(i + 1));
    const view = render(<HostUpdateWatch hosts={hosts} onChange={onChange} />);
    await settle();

    expect(onChange.mock.calls[0][0].get(1).pending).toBe(3);
    // 1 is known and 2 is offline.
    expect([...watching.keys()]).toEqual([3, 4, 5, 6, 7]);
    expect(watching.get(3)).toEqual(["updates"]);

    m.rows.push({ hostId: 3, ...status(0) });
    await settle(11_000);
    expect(watching.has(3)).toBe(false);
    expect(watching.has(8)).toBe(true);

    view.unmount();
    expect(watching.size).toBe(0);
  });

  it("gives up on a host that never answers so the next one gets a turn", async () => {
    const hosts = Array.from({ length: 7 }, (_, i) => host(i + 1));
    render(<HostUpdateWatch hosts={hosts} onChange={vi.fn()} />);
    await settle();
    expect(watching.has(6)).toBe(false);
    await settle(110_000);
    expect([...watching.keys()]).toEqual([6, 7]);
  });

  it("keeps the last result when a read fails", async () => {
    m.fail = true;
    const onChange = vi.fn();
    render(<HostUpdateWatch hosts={[host(1)]} onChange={onChange} />);
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });
});
