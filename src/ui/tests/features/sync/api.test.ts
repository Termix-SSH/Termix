import { beforeEach, describe, expect, it, vi } from "vitest";

const { client } = vi.hoisted(() => ({
  client: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));
vi.mock("@/features/sync/app", () => ({ getApp: () => ({ api: client }) }));

import * as sync from "@/features/sync/sync/api";

beforeEach(() => {
  vi.clearAllMocks();
  client.get.mockResolvedValue({ data: { linked: true } });
  client.post.mockResolvedValue({ data: { linked: true } });
  client.put.mockResolvedValue({ data: { linked: true } });
});

describe("sync api", () => {
  it("links, signs in again and unlinks", async () => {
    const target = { serverUrl: "https://a" };
    await sync.probeServer(target);
    await sync.completeLink({ ...target, token: "x", mode: "merge" });
    await sync.reloginLink("y");
    expect(await sync.unlinkServer(true)).toEqual({ linked: true });
    expect(client.post.mock.calls.map(([url, body]) => [url, body])).toEqual([
      ["/link/probe", target],
      ["/link/complete", { ...target, token: "x", mode: "merge" }],
      ["/link/relogin", { token: "y" }],
      ["/link/unlink", { keepData: true }],
    ]);
  });

  it("gives a sync five minutes to finish", async () => {
    await sync.syncNow();
    await sync.retrySyncErrors();
    expect(client.post).toHaveBeenCalledTimes(2);
    for (const call of client.post.mock.calls) {
      expect(call[2]).toEqual({ timeout: 300_000 });
    }
  });

  it("reads an empty answer as an empty list", async () => {
    client.get.mockResolvedValue({ data: undefined });
    expect(await sync.getLinkPreview()).toEqual({});
    expect(await sync.getSyncConflicts()).toEqual([]);
    expect(await sync.getSyncErrors()).toEqual([]);
  });

  it("settles conflicts and saves settings", async () => {
    await sync.getSyncStatus();
    await sync.settleSyncConflict(3, "mine");
    await sync.settleAllSyncConflicts("server");
    await sync.updateSyncSettings({ disabledTypes: ["hosts"] });
    expect(client.get).toHaveBeenCalledWith("/link/status", undefined);
    expect(client.post.mock.calls.map(([url, body]) => [url, body])).toEqual([
      ["/link/conflicts/3", { keep: "mine" }],
      ["/link/conflicts", { keep: "server" }],
    ]);
    expect(client.put.mock.calls[0].slice(0, 2)).toEqual([
      "/link/settings",
      { disabledTypes: ["hosts"] },
    ]);
  });
});
