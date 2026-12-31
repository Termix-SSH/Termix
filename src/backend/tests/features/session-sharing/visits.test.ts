import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShareRow } from "../../../features/session-sharing/repository.js";
import {
  admitViewer,
  createVisits,
  MAX_VIEWERS,
  setRunningVisits,
} from "../../../features/session-sharing/visits.js";

const HOUR = 3_600_000;
const guest = { userId: null, label: "Guest" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(patch: Partial<ShareRow> = {}) {
  const share = {
    id: "a",
    sessionId: "s1",
    protocol: "ssh",
    permissionLevel: "read-only",
    expiresAt: new Date(Date.now() + HOUR).toISOString(),
    ...patch,
  } as ShareRow;
  const state = { active: true, allowed: true };
  const joined = vi.fn();
  const visits = createVisits({
    repository: {
      findActiveById: async (id) =>
        state.active && id === share.id ? share : null,
      recordJoin: async () => {},
    },
    allowed: async () => state.allowed,
    onJoin: joined,
    log: { error: vi.fn() },
  });
  const enter = async (close = vi.fn()) => {
    const visit = await visits.admit(visits.issue("a", guest));
    visit?.entered(close);
    return { visit, close };
  };
  return { share, state, visits, joined, enter };
}

describe("visits", () => {
  it("cuts a viewer off when the time is up, without anyone asking", async () => {
    const { enter, visits } = setup({
      expiresAt: new Date(Date.now() + 10_000).toISOString(),
    });
    const { close } = await enter();
    await vi.advanceTimersByTimeAsync(9000);
    expect(close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(close).toHaveBeenCalledOnce();
    expect(visits.viewers("a").length).toBe(0);
    expect((await enter()).visit).toBeNull();
  });

  it("notices within 15 seconds that someone may not take part any more", async () => {
    for (const lost of ["active", "allowed"] as const) {
      const { enter, state } = setup();
      const { close } = await enter();
      state[lost] = false;
      await vi.advanceTimersByTimeAsync(15_000);
      expect(close).toHaveBeenCalledOnce();
    }
  });

  it("cuts someone off at once when their access changed", async () => {
    const { enter, state, visits } = setup();
    const { close } = await enter();
    visits.recheck();
    await vi.advanceTimersByTimeAsync(0);
    expect(close).not.toHaveBeenCalled();
    state.allowed = false;
    visits.recheck();
    await vi.advanceTimersByTimeAsync(0);
    expect(close).toHaveBeenCalledOnce();
  });

  it("knows who is there", async () => {
    const { visits, enter } = setup();
    const { visit } = await enter();
    expect(visits.viewers("a")).toEqual([guest]);
    visit!.left();
    expect(visits.viewers("a")).toEqual([]);
  });

  it("lets a ticket go stale", async () => {
    const { visits } = setup();
    const ticket = visits.issue("a", guest);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await visits.admit(ticket)).toBeNull();
  });

  it("frees the place of someone who never finishes connecting", async () => {
    const { visits, joined } = setup();
    const visit = await visits.admit(visits.issue("a", guest));
    expect(visits.viewers("a").length).toBe(1);
    await vi.advanceTimersByTimeAsync(32_000);
    expect(visits.viewers("a").length).toBe(0);
    const close = vi.fn();
    visit!.entered(close);
    expect(close).toHaveBeenCalledOnce();
    expect(joined).not.toHaveBeenCalled();
  });

  it("ends a share for someone who is just connecting", async () => {
    const { visits } = setup();
    const visit = await visits.admit(visits.issue("a", guest));
    visits.end("a");
    const close = vi.fn();
    visit!.entered(close);
    expect(close).toHaveBeenCalledOnce();
  });

  it("ends a share while a ticket is being checked", async () => {
    const { visits } = setup();
    const pending = visits.admit(visits.issue("a", guest));
    visits.end("a");
    expect(await pending).toBeNull();
  });

  it("holds a limited number of viewers", async () => {
    const { enter } = setup();
    const all = [];
    for (let i = 0; i < MAX_VIEWERS; i++) all.push(await enter());
    expect((await enter()).visit).toBeNull();
    all[0].visit!.left();
    expect((await enter()).visit).not.toBeNull();
  });

  it("goes on when one viewer can't be closed", async () => {
    const { visits, enter } = setup();
    await enter(
      vi.fn(() => {
        throw new Error("gone");
      }),
    );
    const { close } = await enter();
    visits.closeAll();
    expect(close).toHaveBeenCalledOnce();
    expect(visits.viewers("a").length).toBe(0);
  });

  it("lets nobody in while the feature is not running", async () => {
    const { visits } = setup();
    const ticket = visits.issue("a", guest);
    expect(await admitViewer(ticket)).toBeNull();
    setRunningVisits(visits);
    expect(await admitViewer(ticket)).toMatchObject({ sessionId: "s1" });
    setRunningVisits(null);
  });
});
