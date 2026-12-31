import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginHostRecord, TermixApp } from "@/app-api";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import { manifest as manifestJson } from "../../../../backend/features/proxmox/manifest.js";
import "@/features";
import { hasFeatureFrontend } from "@/registry/feature-frontends";
import strings from "@/locales/en.json";

const toast = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toast } }));

import * as proxmox from "@/features/proxmox";
import { useSourcesRequest } from "@/hosts/page-requests";
import { renderHook } from "@testing-library/react";

const manifest = manifestJson as unknown as PluginManifest;
const node = {
  id: "7",
  name: "pve",
  syncId: "sync-7",
  pluginSettings: { proxmox: { enableProxmox: true } },
} as unknown as PluginHostRecord;
const guest = (link: Record<string, unknown> = {}) =>
  ({
    id: "8",
    name: "web",
    pluginSettings: {
      proxmox: {
        proxmoxConfig: {
          source: { source: "proxmox", sourceHostId: 7, vmid: 101, ...link },
        },
      },
    },
  }) as unknown as PluginHostRecord;

let rendered: RenderedPluginApp | null = null;
afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

it("adds three tabs, one host tool and one import item, and nothing else", async () => {
  expect(hasFeatureFrontend("proxmox")).toBe(true);
  rendered = await renderWithApp(proxmox, {
    manifest,
    locales: strings.features.proxmox,
  });
  const { registered } = rendered;
  expect(registered.tabs().sort()).toEqual([
    "proxmox",
    "proxmox-console",
    "proxmox-screen",
  ]);
  expect(registered.hostActions()).toEqual([
    expect.objectContaining({ id: "proxmox", tabType: "proxmox" }),
  ]);
  expect(registered.slot("hosts.importMenu")).toHaveLength(1);
  expect(registered.panels()).toEqual([]);
  expect(registered.railItems()).toEqual([]);
  expect(registered.dashboardCards()).toEqual([]);
});

describe("its host menu", () => {
  interface MenuItem {
    id: string;
    when: (host: PluginHostRecord) => boolean;
    run: (host: PluginHostRecord, shell: object) => void;
  }
  const post = vi.fn(async () => ({}));
  const confirm = vi.fn(async () => true);
  const openSingletonTab = vi.fn();
  let menu: Map<string, MenuItem>;
  let tool: { when: (host: PluginHostRecord) => boolean };
  let importGuests: () => void;
  let stop: () => void;

  async function start(allowed = true) {
    menu = new Map();
    const app = {
      t: (key: string) => key,
      api: { post },
      confirm,
      hasPermission: async () => allowed,
      listHosts: async () => [node, guest()],
      tabs: { openSingletonTab },
      onDispose: (fn: () => void) => (stop = fn),
      registerTab: vi.fn(),
      registerHostAction: (action: typeof tool) => (tool = action),
      registerHostContextMenuItem: (item: MenuItem) => menu.set(item.id, item),
      registerAction: (_id: string, run: () => void) => (importGuests = run),
      registerSlotContribution: vi.fn(),
    };
    proxmox.activate(app as unknown as TermixApp);
    await Promise.resolve();
  }
  const run = (id: string, host = guest()) =>
    menu.get(`proxmox.${id}`)!.run(host, {});

  beforeEach(() => vi.clearAllMocks());
  afterEach(() => stop());

  it("shows on guests only, and only with the permission", async () => {
    await start();
    expect(menu.get("proxmox.start")!.when(guest())).toBe(true);
    expect(menu.get("proxmox.stop")!.when(node)).toBe(false);
    expect(tool.when(node)).toBe(true);
    expect(tool.when(guest())).toBe(false);
    stop();
    await start(false);
    expect(menu.get("proxmox.start")!.when(guest())).toBe(false);
    expect(tool.when(node)).toBe(false);
  });

  it("starts at once and asks before a stop", async () => {
    await start();
    run("start");
    await vi.waitFor(() =>
      expect(post).toHaveBeenCalledWith("/guests/7/101/power/start"),
    );
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockResolvedValueOnce(false);
    run("stop");
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledTimes(1);
    run("stop");
    await vi.waitFor(() =>
      expect(post).toHaveBeenLastCalledWith("/guests/7/101/power/stop"),
    );
  });

  it("finds the node by its sync id first", async () => {
    await start();
    run("start", guest({ sourceHostId: 99, sourceSyncId: "sync-7" }));
    await vi.waitFor(() =>
      expect(post).toHaveBeenCalledWith("/guests/7/101/power/start"),
    );
  });

  it("says when the node is gone or does not answer", async () => {
    await start();
    run("start", guest({ sourceHostId: 99 }));
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("errors.noHost"));
    post.mockRejectedValueOnce(new Error("no"));
    run("start");
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith("errors.connect"),
    );
  });

  it("opens the shared import screen", async () => {
    await start();
    importGuests();
    expect(openSingletonTab).toHaveBeenCalledWith("hosts");
    expect(renderHook(() => useSourcesRequest()).result.current).toEqual({
      view: "add",
      type: "proxmox",
    });
  });
});
