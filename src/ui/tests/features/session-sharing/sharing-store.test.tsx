import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  settings: vi.fn(),
  shares: vi.fn(),
  origin: "local",
  watching: 0,
}));
vi.mock("@/features/session-sharing/sharing-api", () => ({
  getSharingSettings: m.settings,
  listShares: m.shares,
  sharingOrigin: () => m.origin,
}));
vi.mock("@/lib/visible-interval", () => ({
  runVisibleInterval: () => {
    m.watching++;
    return () => m.watching--;
  },
}));

import {
  allowSharing,
  canShare,
  closeShareDialog,
  loadSharing,
  refreshShares,
  shareAction,
  useSharing,
} from "@/features/session-sharing/sharing-store";

const target = { hostId: 1, sessionId: "s1", protocol: "ssh" };

beforeEach(() => {
  m.settings.mockReset().mockResolvedValue({ enabled: true, url: null });
  m.shares.mockReset().mockResolvedValue([]);
  m.origin = "local";
});
afterEach(() => act(() => allowSharing(false)));

describe("the sharing store", () => {
  it("asks nothing for someone who may not share", async () => {
    await loadSharing();
    expect(m.settings).not.toHaveBeenCalled();
    expect(canShare(target, null)).toBe(false);
  });

  it("asks once, and again after a failure", async () => {
    allowSharing(true);
    m.settings.mockRejectedValueOnce(new Error("down"));
    await loadSharing();
    expect(canShare(target, null)).toBe(false);
    await Promise.all([loadSharing(), loadSharing()]);
    expect(m.settings).toHaveBeenCalledTimes(2);
    expect(canShare(target, null)).toBe(true);
  });

  it("offers nothing while an admin has sharing off", async () => {
    m.settings.mockResolvedValue({ enabled: false, url: null });
    allowSharing(true);
    await loadSharing();
    expect(m.shares).not.toHaveBeenCalled();
    expect(shareAction(target, null)).toBeNull();
  });

  it("only offers sessions other people could join", async () => {
    allowSharing(true);
    await loadSharing();
    expect(canShare(null, null)).toBe(false);
    expect(canShare({ ...target, hostId: 0 }, null)).toBe(false);
    expect(canShare({ ...target, protocol: "moonlight" }, null)).toBe(false);
    expect(canShare({ ...target, origin: "remote" }, null)).toBe(false);
    const host = (allowSessionSharing?: boolean) => ({
      pluginSettings: { "session-sharing": { allowSessionSharing } },
    });
    expect(canShare(target, host(false))).toBe(false);
    expect(canShare(target, host(true))).toBe(true);
    expect(canShare(target, host())).toBe(true);
    // In the desktop app only the linked server's sessions can be reached.
    m.origin = "remote";
    expect(canShare(target, null)).toBe(false);
    expect(canShare({ ...target, origin: "remote" }, null)).toBe(true);
  });

  it("opens the dialog for the session its action belongs to", async () => {
    allowSharing(true);
    await loadSharing();
    const { result } = renderHook(() => useSharing());
    act(() => shareAction(target, null)!.run());
    expect(result.current.dialogFor).toBe("s1");
    act(() => closeShareDialog());
    expect(result.current.dialogFor).toBeNull();
  });

  it("keeps looking only while something is shared", async () => {
    allowSharing(true);
    await loadSharing();
    expect(m.watching).toBe(0);
    m.shares.mockResolvedValue([{ id: "a" }]);
    await refreshShares();
    await refreshShares();
    expect(m.watching).toBe(1);
    m.shares.mockRejectedValueOnce(new Error("down"));
    await refreshShares();
    expect(m.watching).toBe(1);
    m.shares.mockResolvedValue([]);
    await refreshShares();
    expect(m.watching).toBe(0);
  });
});
