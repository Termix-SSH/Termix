import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { PluginHostRecord, TermixApp } from "@/app-api";
import "@/features";
import { hasFeatureFrontend } from "@/registry/feature-frontends";

const mocks = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  desktop: false,
  origin: "local",
  remoteId: 41 as number | null,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/lib/electron", () => ({ isElectron: () => mocks.desktop }));
vi.mock("@/api/connection-origin", () => ({
  resolveConnectionOrigin: async () => mocks.origin,
}));
vi.mock("@/api/remote-server-api", () => ({
  resolveRemoteHostId: async () => mocks.remoteId,
}));

import { activate } from "@/features/wake-on-lan";
import { WakeButton } from "@/features/wake-on-lan/WakeButton";
import { setShellHosts } from "@/registry/shell-bridge";

const nas = (values: object = { macAddress: "01:23:45:67:89:ab" }) =>
  ({
    id: "7",
    name: "NAS",
    syncId: "sync-7",
    pluginSettings: { "wake-on-lan": values },
  }) as unknown as PluginHostRecord;

interface Item {
  id: string;
  when: (host: PluginHostRecord) => boolean;
  run: (host: PluginHostRecord) => void;
}
let item: Item;
let stop: () => void;
const post = vi.fn(async (_path: string) => ({}));
const apiFor = vi.fn((_origin: string) => ({ post }));

async function start(allowed = true) {
  activate({
    t: (key: string) => key,
    apiFor,
    hasPermission: async () => allowed,
    onDispose: (fn: () => void) => (stop = fn),
    registerHostContextMenuItem: (next: Item) => (item = next),
  } as unknown as TermixApp);
  await Promise.resolve();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.desktop = false;
  mocks.origin = "local";
  mocks.remoteId = 41;
  setShellHosts([
    {
      ...nas(),
      pluginSettings: { "ssh-terminal": {}, ...nas().pluginSettings },
    },
  ] as never);
});
afterEach(() => {
  stop();
  cleanup();
});

describe("Wake in the host menu", () => {
  it("shows for hosts with a MAC address and the permission", async () => {
    expect(hasFeatureFrontend("wake-on-lan")).toBe(true);
    await start();
    expect(item.when(nas())).toBe(true);
    expect(item.when(nas({}))).toBe(false);
    expect(item.when({ id: "1" } as unknown as PluginHostRecord)).toBe(false);
    stop();
    expect(item.when(nas())).toBe(false);
    await start(false);
    expect(item.when(nas())).toBe(false);
  });

  it("asks the server to wake it", async () => {
    await start();
    item.run(nas());
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith("/host/7/wake");
  });

  it("asks the linked server when the desktop app connects from there", async () => {
    mocks.desktop = true;
    mocks.origin = "remote";
    await start();
    item.run(nas());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/host/41/wake"));
    expect(apiFor).toHaveBeenCalledWith("remote");
    mocks.remoteId = null;
    item.run(nas());
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("errors.failed"),
    );
  });

  it("says why it could not", async () => {
    await start();
    post.mockRejectedValueOnce({
      response: { data: { key: "features.wake-on-lan.errors.noAccess" } },
    });
    item.run(nas());
    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith("errors.noAccess"),
    );
  });
});

describe("the Wake button of an offline view", () => {
  it("wakes the host", async () => {
    await start();
    render(<WakeButton hostId={7} />);
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/host/7/wake"));
  });

  it("is not there without a MAC address or a host", async () => {
    await start();
    setShellHosts([nas({})] as never);
    const { container, rerender } = render(<WakeButton hostId={7} />);
    expect(container.innerHTML).toBe("");
    rerender(<WakeButton hostId={8} />);
    expect(container.innerHTML).toBe("");
  });
});
