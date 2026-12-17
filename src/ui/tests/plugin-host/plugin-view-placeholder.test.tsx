import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { PluginSummary } from "@/api/plugins-api";

const perms = vi.hoisted(() => ({ admin: true }));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({
    has: (id: string) => perms.admin && id === "admin.plugins.manage",
  }),
}));

const { resetPluginStore, setPluginSummaries } =
  await import("@/plugin-host/plugin-store");
const { PluginViewPlaceholder } =
  await import("@/plugin-host/PluginViewPlaceholder");
const { OPEN_PLUGINS_EVENT, takePendingPluginDetail } =
  await import("@/plugins/open-plugins");

function old(overrides: Partial<PluginSummary> = {}): PluginSummary {
  return {
    id: "gizmo",
    name: "Gizmo",
    version: "1.0.0",
    enabled: true,
    state: "enabled",
    needsUpdate: true,
    contributes: {
      tabs: [{ id: "gizmo-tab", titleKey: "t", icon: "Box", openFrom: [] }],
    },
    ...overrides,
  };
}

afterEach(() => {
  resetPluginStore();
  perms.admin = true;
  takePendingPluginDetail();
});

describe("PluginViewPlaceholder", () => {
  it("says a plugin made for an older Termix needs an update and opens its page", () => {
    setPluginSummaries([old()]);
    const seen: unknown[] = [];
    const listen = (event: Event) => seen.push((event as CustomEvent).detail);
    window.addEventListener(OPEN_PLUGINS_EVENT, listen);
    render(<PluginViewPlaceholder kind="tab" viewId="gizmo-tab" />);
    const box = screen.getByTestId("plugin-view-placeholder");
    expect(box.dataset.status).toBe("outdated");
    expect(box.textContent).toContain("plugins.runtime.needsUpdate");
    fireEvent.click(screen.getByText("plugins.runtime.openPage"));
    window.removeEventListener(OPEN_PLUGINS_EVENT, listen);
    expect(seen).toEqual(["gizmo"]);
    // A Plugins page that opens because of it shows that plugin once.
    expect(takePendingPluginDetail()).toBe("gizmo");
    expect(takePendingPluginDetail()).toBeNull();
  });

  it("tells people who can't manage plugins to ask an admin", () => {
    perms.admin = false;
    setPluginSummaries([old()]);
    render(<PluginViewPlaceholder kind="tab" viewId="gizmo-tab" />);
    expect(screen.getByTestId("plugin-view-placeholder").textContent).toContain(
      "plugins.runtime.needsUpdateAskAdmin",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps the browse button for a plugin that is only off", () => {
    setPluginSummaries([old({ needsUpdate: undefined, enabled: false })]);
    render(<PluginViewPlaceholder kind="tab" viewId="gizmo-tab" />);
    expect(screen.getByText("plugins.manager.browsePlugins")).toBeTruthy();
  });

  it("does not call a running plugin removed when it skips a view", () => {
    setPluginSummaries([old({ needsUpdate: undefined })]);
    render(<PluginViewPlaceholder kind="tab" viewId="gizmo-tab" />);
    const box = screen.getByTestId("plugin-view-placeholder");
    expect(box.dataset.status).toBe("missing");
    expect(box.textContent).toContain("plugins.runtime.notOfferedHint");
    expect(box.textContent).not.toContain("plugins.runtime.missingHint");
  });
});
