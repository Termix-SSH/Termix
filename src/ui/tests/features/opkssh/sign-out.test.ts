import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginHostRecord, TermixApp } from "@/app-api";

const mocks = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  desktop: false,
  origin: "local",
  remoteId: 41 as number | null,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/electron", () => ({ isElectron: () => mocks.desktop }));
vi.mock("@/lib/connection-origin", () => ({
  resolveConnectionOrigin: async () => mocks.origin,
}));
vi.mock("@/lib/remote-server-api", () => ({
  resolveRemoteHostId: async () => mocks.remoteId,
}));

import { activate } from "@/features/opkssh";

interface Item {
  id: string;
  when: (host: PluginHostRecord) => boolean;
  run: (host: PluginHostRecord) => void;
}
let item: Item;
const remove = vi.fn(async (_path: string) => ({}));
const apiFor = vi.fn((_origin: string) => ({ delete: remove }));
const host = (authType: string) =>
  ({ id: "7", name: "web", syncId: "s", authType }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(mocks, { desktop: false, origin: "local", remoteId: 41 });
  activate({
    t: (key: string) => key,
    apiFor,
    registerSlotContribution: () => {},
    registerSettingsComponent: () => {},
    registerHostContextMenuItem: (next: Item) => (item = next),
  } as unknown as TermixApp);
});

describe("forgetting an OPKSSH sign-in", () => {
  it("is only on hosts that sign in with OPKSSH", () => {
    expect(item.when(host("opkssh"))).toBe(true);
    expect(item.when(host("password"))).toBe(false);
  });

  it("removes the saved sign-in of the host", async () => {
    item.run(host("opkssh"));
    await vi.waitFor(() => expect(mocks.toast.success).toHaveBeenCalled());
    expect(remove).toHaveBeenCalledWith("/token/7");
  });

  it("uses the linked server's host id on the desktop", async () => {
    Object.assign(mocks, { desktop: true, origin: "remote" });
    item.run(host("opkssh"));
    await vi.waitFor(() => expect(remove).toHaveBeenCalledWith("/token/41"));
    expect(apiFor).toHaveBeenCalledWith("remote");
    mocks.remoteId = null;
    item.run(host("opkssh"));
    await vi.waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
  });
});
