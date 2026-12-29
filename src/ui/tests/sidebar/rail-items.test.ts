import { afterEach, describe, expect, it } from "vitest";
import { Boxes } from "lucide-react";
import {
  permittedRailItems,
  RAIL_ITEMS,
  registerRailItem,
  resetRegisteredRailItems,
  rightDockableIds,
  railItemLabel,
  visibleRailItems,
  applyRailOrder,
  moveRailItem,
} from "@/sidebar/rail-items";
import { resetPanels } from "@/registry/panel-registry";

afterEach(() => {
  resetRegisteredRailItems();
  resetPanels();
});
describe("RAIL_ITEMS", () => {
  it("keeps the destinations that shipped before the lists were merged", () => {
    // Guards against a destination silently disappearing now that the rail,
    // the settings toggles, the sidebar titles and the mobile bar all read
    // from this one list.
    // "sftp" moved to the file-manager plugin's own registerRailItem,
    // "port-forwarding" to the tunnels plugin's, "serial" to the serial
    // plugin's, "collab" to the session-sharing plugin's, and "session-logs"
    // to the session-recording plugin's, "termix-id" to the termix-identity
    // plugin's, "ssh-tools" and "macros" to the ssh-terminal plugin's, and "sync" to
    // the sync plugin's.
    expect(RAIL_ITEMS.map((item) => item.id)).toEqual([
      "hosts",
      "credentials",
      "connections",
      "quick-connect",
      "plugins",
    ]);
  });

  it("opens the Plugins tab only for plugin managers", () => {
    const plugins = RAIL_ITEMS.find((item) => item.id === "plugins");
    expect(plugins).toMatchObject({
      kind: "tab",
      placement: "footer",
      permission: "admin.plugins.manage",
    });
  });
  it("marks core's mobile primary slots", () => {
    expect(
      RAIL_ITEMS.filter((item) => item.mobilePrimary).map((item) => item.id),
    ).toEqual(["hosts", "quick-connect"]);
  });
  it("keeps the mounted-but-hidden panels out of the right dock", () => {
    // Hosts, credentials and fleets stay mounted while hidden and share editing
    // state, so a second live instance in the right dock would fight the first.
    for (const id of ["hosts", "credentials"]) {
      expect(
        rightDockableIds(),
        `${id} must not be right-dockable`,
      ).not.toContain(id);
    }
  });

  it("only offers reference panels in the right dock", () => {
    expect(rightDockableIds()).toEqual(["connections"]);
  });
});

describe("registered rail items", () => {
  const item = (id: string, extra: object = {}) => ({
    id,
    icon: Boxes,
    labelKey: `nav.${id}`,
    pluginId: "p",
    ...extra,
  });

  it("places items after their anchor, keeping their own order", () => {
    registerRailItem(item("second", { after: "connections", order: 2 }));
    registerRailItem(item("first", { after: "connections", order: 1 }));
    const ids = visibleRailItems().map((entry) => entry.id);
    const at = ids.indexOf("connections");
    expect(ids.slice(at + 1, at + 3)).toEqual(["first", "second"]);
  });

  it("goes to the end when its anchor does not exist", () => {
    registerRailItem(item("orphan", { after: "nowhere" }));
    expect(visibleRailItems().at(-1)?.id).toBe("orphan");
  });
  it("labels a registered item by its own key", () => {
    registerRailItem(item("labelled"));
    expect(railItemLabel("labelled", (key) => `t:${key}`)).toBe(
      "t:nav.labelled",
    );
  });

  it("disposes only the entry it registered", () => {
    const dispose = registerRailItem(item("same", { order: 1 }));
    registerRailItem(item("same", { order: 2 }));
    dispose();
    expect(visibleRailItems().map((entry) => entry.id)).toContain("same");
  });
});

describe("railItemLabel", () => {
  it("translates known destinations", () => {
    expect(railItemLabel("hosts", () => "Hosts")).toBe("Hosts");
  });

  it("falls back to the id for anything unknown", () => {
    expect(railItemLabel("not-a-view", (k) => k)).toBe("not-a-view");
  });

  describe("electron-only items", () => {
    afterEach(() => {
      delete (window as { IS_ELECTRON?: boolean }).IS_ELECTRON;
    });

    const desktopOnly = {
      id: "desktop-only",
      icon: Boxes,
      labelKey: "nav.desktopOnly",
      pluginId: "p",
      electronOnly: true,
    };

    it("hides electron-only destinations in the browser build", () => {
      const dispose = registerRailItem(desktopOnly);
      const ids = visibleRailItems().map((item) => item.id);
      dispose();
      expect(ids).not.toContain("desktop-only");
    });

    it("shows electron-only destinations in the desktop app", () => {
      (window as { IS_ELECTRON?: boolean }).IS_ELECTRON = true;
      const dispose = registerRailItem(desktopOnly);
      const ids = visibleRailItems().map((item) => item.id);
      dispose();
      expect(ids).toContain("desktop-only");
    });

    it("keeps every non-electron item in both builds", () => {
      const browser = visibleRailItems().map((item) => item.id);
      (window as { IS_ELECTRON?: boolean }).IS_ELECTRON = true;
      const desktop = visibleRailItems().map((item) => item.id);
      const electronOnly = RAIL_ITEMS.filter((item) => item.electronOnly).map(
        (item) => item.id,
      );
      expect(desktop.filter((id) => !electronOnly.includes(id))).toEqual(
        browser,
      );
    });
  });
});

describe("permittedRailItems", () => {
  const items = [
    { id: "open", icon: Boxes, labelKey: "nav.hosts" },
    {
      id: "gated",
      icon: Boxes,
      labelKey: "nav.hosts",
      permission: "demo.use",
    },
  ];

  it("hides an item gated on a permission the user lacks", () => {
    const ids = permittedRailItems(items, {
      loaded: true,
      has: () => false,
    }).map((item) => item.id);
    expect(ids).toEqual(["open"]);
  });

  it("shows it once the user holds the permission", () => {
    const ids = permittedRailItems(items, {
      loaded: true,
      has: (permission) => permission === "demo.use",
    }).map((item) => item.id);
    expect(ids).toEqual(["open", "gated"]);
  });

  it("keeps gated items hidden until permissions have loaded", () => {
    const ids = permittedRailItems(items, {
      loaded: false,
      has: () => true,
    }).map((item) => item.id);
    expect(ids).toEqual(["open"]);
  });
});

describe("rail order", () => {
  const item = (id: string, group: "objects" | "tools" = "tools") =>
    ({ id, icon: Boxes, labelKey: id, group }) as const;
  const items = [
    item("hosts", "objects"),
    item("credentials", "objects"),
    item("snippets"),
    item("macros"),
    item("history"),
  ];

  it("leaves the default order without a saved one", () => {
    expect(applyRailOrder(items, undefined)).toBe(items);
    expect(applyRailOrder(items, [])).toBe(items);
  });

  it("puts listed items in the saved order and keeps the rest in place", () => {
    const ids = applyRailOrder(items, ["history", "snippets"]).map(
      (entry) => entry.id,
    );
    expect(ids).toEqual([
      "hosts",
      "credentials",
      "history",
      "macros",
      "snippets",
    ]);
  });

  it("moves an item before another, or to the end of its band", () => {
    expect(moveRailItem(items, "history", "snippets")).toEqual([
      "hosts",
      "credentials",
      "history",
      "snippets",
      "macros",
    ]);
    expect(moveRailItem(items, "hosts", null)).toEqual([
      "credentials",
      "hosts",
      "snippets",
      "macros",
      "history",
    ]);
  });
});
