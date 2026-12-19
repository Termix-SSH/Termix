import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { Host, Tab } from "@/types/ui-types";
import { hasFeatureFrontend, importFeatureFrontend } from "@/features";
import { AppsIcon } from "@/components/icons";
import { getTabType } from "@/shell/tab-registry";
import { tabIconComponent } from "@/shell/tabUtils";
import {
  pagesLeftBehind,
  sessionTabs,
  tabPlace,
} from "@/shell/frame/tab-places";
import { hostToolLayout } from "@/shell/frame/tool-tabs";

const FEATURES = readdirSync(join(__dirname, "../../../features")).filter(
  (id) => hasFeatureFrontend(id),
);

const saved = { id: "9", name: "Testing" } as unknown as Host;
const unsaved = { id: "local-1", name: "Local" } as unknown as Host;
const isSaved = (id: string) => id === "9";
const dashboard = { id: "dash", type: "dashboard", label: "Dashboard" } as Tab;

const apps: RenderedPluginApp[] = [];
let types: string[] = [];

beforeAll(async () => {
  for (const id of FEATURES) {
    const plugin = (await importFeatureFrontend(id)) as never;
    const { manifest } = await import(
      `../../../../backend/features/${id}/manifest.ts`
    );
    apps.push(await renderWithApp(plugin, { manifest }));
  }
  types = apps.flatMap((app) => app.registered.tabs());
}, 60_000);

afterAll(async () => {
  for (const app of apps) await app.deactivate();
});

/** Where the tab shows with the tab bar off, and that it has a close there. */
function reachable(tab: Tab): boolean {
  const place = tabPlace(tab, isSaved);
  if (place === "dashboard") return true;
  if (place === "tool") {
    const layout = hostToolLayout([], [tab]);
    const inTool = layout.tools.some((slot) => slot.open?.id === tab.id);
    const loose = layout.loose.some((other) => other.id === tab.id);
    return inTool || loose;
  }
  if (place === "page") {
    // A page closes once left, so it never waits out of sight.
    return pagesLeftBehind([dashboard, tab], dashboard.id, () => false).some(
      (other) => other.id === tab.id,
    );
  }
  return sessionTabs([dashboard, tab], isSaved, dashboard.id).some(
    (other) => other.id === tab.id,
  );
}

describe("tabs with the tab bar off", () => {
  it("finds the built-in tab types", () => {
    expect(types.length).toBeGreaterThan(15);
    for (const type of [
      "terminal",
      "files",
      "file-editor",
      "rdp",
      "credentials",
    ])
      expect(types).toContain(type);
  });

  it("gives every tab type a place it can be seen and closed", () => {
    const lost: string[] = [];
    for (const type of types) {
      const def = getTabType(type);
      const hosts = def?.hostless ? [undefined, saved] : [saved, unsaved];
      for (const host of hosts) {
        const tab = { id: `t-${type}`, type, label: type, host } as Tab;
        if (!reachable(tab)) lost.push(`${type} (${host?.name ?? "no host"})`);
      }
    }
    expect(lost).toEqual([]);
  });

  it("gives every tab type its own icon", () => {
    const core = ["split-screen", "plugins", "user-profile", "admin-settings"];
    const bare = [...types, ...core].filter(
      (type) => tabIconComponent(type) === AppsIcon,
    );
    expect(bare).toEqual([]);
  });

  it("keeps a page with unsaved changes open and lists it", () => {
    const page = { id: "c", type: "credentials", label: "Credentials" } as Tab;
    const dirty = (id: string) => id === "c";
    expect(pagesLeftBehind([dashboard, page], "dash", dirty)).toEqual([]);
    expect(sessionTabs([dashboard, page], isSaved, "dash", dirty)).toEqual([
      page,
    ]);
    expect(sessionTabs([dashboard, page], isSaved, "c", dirty)).toEqual([]);
  });

  it("lists sessions with no saved host and splits, not panes", () => {
    const local = { id: "l", type: "terminal", label: "Local", host: unsaved };
    const split = {
      id: "s",
      type: "split-screen",
      label: "Split 1",
      split: {
        root: { kind: "pane", id: "p", tabId: "x" },
        focusedPaneId: "p",
      },
    };
    const pane = { ...local, id: "x", parentSplitTabId: "s" };
    const tool = { id: "h", type: "terminal", label: "Testing", host: saved };
    const list = [dashboard, local, split, pane, tool] as Tab[];
    expect(sessionTabs(list, isSaved, "dash").map((t) => t.id)).toEqual([
      "l",
      "s",
    ]);
  });

  it("closes only the pages left behind, never the front one", () => {
    const settings = { id: "p", type: "admin-settings", label: "Settings" };
    const tool = { id: "h", type: "terminal", label: "Testing", host: saved };
    const list = [dashboard, settings, tool] as Tab[];
    expect(pagesLeftBehind(list, "h", () => false).map((t) => t.id)).toEqual([
      "p",
    ]);
    expect(pagesLeftBehind(list, "p", () => false)).toEqual([]);
  });
});
