import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  desktop: false,
  origins: [] as unknown[],
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}));
vi.mock("@/lib/electron", () => ({ isElectron: () => m.desktop }));
vi.mock("@/lib/plugin-transport", () => ({
  createPluginApi: () => ({}),
  pluginApiFor: (id: string, origin: string) => {
    m.origins.push([id, origin]);
    return { get: m.get, post: m.post, delete: m.delete };
  },
}));

import * as api from "@/features/session-sharing/sharing-api";

const refused = (status?: number) =>
  Object.assign(new Error("no"), status ? { response: { status } } : {});

beforeEach(() => {
  m.desktop = false;
  m.origins = [];
  for (const call of [m.get, m.post, m.delete]) call.mockReset();
});

describe("the sharing api", () => {
  it("talks to the linked server from the desktop app", async () => {
    m.get.mockResolvedValue({ data: { shares: [] } });
    await api.listShares();
    m.desktop = true;
    await api.listShares();
    expect(m.origins).toEqual([
      ["session-sharing", "local"],
      ["session-sharing", "remote"],
    ]);
  });

  it("makes, lists and ends shares", async () => {
    m.post.mockResolvedValue({ data: { shareId: "a" } });
    const share = {
      hostId: 1,
      sessionId: "s",
      protocol: "ssh",
      shareType: "link",
      permissionLevel: "read-only",
      expiryHours: 1,
    } as const;
    expect(await api.createShare(share)).toEqual({ shareId: "a" });
    expect(m.post).toHaveBeenCalledWith("/create", share);

    m.get.mockResolvedValueOnce({ data: { shares: [1] } });
    expect(await api.listShares()).toEqual([1]);
    m.get.mockResolvedValueOnce({ data: { enabled: true, url: null } });
    expect(await api.getSharingSettings()).toEqual({
      enabled: true,
      url: null,
    });
    m.get.mockResolvedValueOnce({ data: { users: [2] } });
    expect(await api.listShareUsers()).toEqual([2]);
    m.get.mockResolvedValueOnce({ data: [3] });
    expect(await api.listIncoming()).toEqual([3]);
    await api.endShare("a/b");
    expect(m.delete).toHaveBeenCalledWith("/a%2Fb");
  });
});

describe("opening a share", () => {
  it("posts the password, never puts it in the address", async () => {
    const share = { token: "t" };
    m.post.mockResolvedValue({ data: share });
    expect(await api.openShare({ link: "a b" }, "secret")).toEqual({
      kind: "ready",
      share,
    });
    expect(m.post).toHaveBeenCalledWith("/resolve/a%20b", {
      password: "secret",
    });
    await api.openShare({ link: "x" });
    expect(m.post).toHaveBeenLastCalledWith("/resolve/x", {});
    await api.openShare({ shareId: "id" });
    expect(m.post).toHaveBeenLastCalledWith("/id/join");
  });

  it("says what stands in the way", async () => {
    m.post.mockResolvedValueOnce({ data: { passwordRequired: true } });
    expect(await api.openShare({ link: "x" })).toEqual({
      kind: "password",
      wrong: false,
    });
    for (const [status, opened] of [
      [403, { kind: "password", wrong: true }],
      [404, { kind: "gone" }],
      [429, { kind: "busy" }],
      [500, { kind: "failed" }],
      [undefined, { kind: "failed" }],
    ] as const) {
      m.post.mockRejectedValueOnce(refused(status));
      expect(await api.openShare({ link: "x" }, "p")).toEqual(opened);
    }
  });
});
