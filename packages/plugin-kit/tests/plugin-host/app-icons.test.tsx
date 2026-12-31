import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { createElement, type ComponentType } from "react";
import { Power } from "lucide-react";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { createPluginApp } from "@/plugin-host/app";
import { withIconBoundary } from "@/plugin-host/scope";
import {
  listRegisteredRailItems,
  resetRegisteredRailItems,
} from "@/sidebar/rail-items";
import {
  listHostActions,
  resetHostContributions,
} from "@/sidebar/host-contributions";
import { listHostProtocols } from "@/sidebar/host-protocols";

const MANIFEST = {
  id: "fixture",
  name: "Fixture",
  contributes: {
    panels: [
      { id: "no-icon", titleKey: "title" },
      { id: "element-icon", titleKey: "title" },
      { id: "string-icon", titleKey: "title" },
      { id: "lucide-icon", titleKey: "title" },
    ],
  },
} as unknown as PluginManifest;

type Icon = ComponentType<{ className?: string }>;

/** Draws every icon the way a layout's All apps list does. */
function drawAll(icons: Icon[]) {
  return render(
    <div>
      {icons.map((Item, index) => (
        <Item key={index} className="size-4" />
      ))}
    </div>,
  );
}

describe("plugin icons a layout draws", () => {
  afterEach(() => {
    resetRegisteredRailItems();
    resetHostContributions();
    vi.restoreAllMocks();
  });

  it("never hands a layout an undefined or object rail icon", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { app, dispose } = createPluginApp(
      "fixture",
      MANIFEST,
      (MANIFEST.contributes ?? null) as never,
    );
    app.registerRailItem({ id: "no-icon", titleKey: "title" } as never);
    app.registerRailItem({
      id: "element-icon",
      titleKey: "title",
      icon: createElement(Power) as never,
    });
    app.registerRailItem({
      id: "string-icon",
      titleKey: "title",
      icon: "Power" as never,
    });
    app.registerRailItem({ id: "lucide-icon", titleKey: "title", icon: Power });

    const items = listRegisteredRailItems();
    expect(items).toHaveLength(4);
    const { container } = drawAll(items.map((item) => item.icon));
    expect(container.querySelectorAll("svg")).toHaveLength(4);
    expect(container.querySelectorAll(".lucide-puzzle")).toHaveLength(2);
    expect(container.querySelectorAll(".lucide-power")).toHaveLength(2);
    dispose();
  });

  it("fills a host action and protocol that came without an icon", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { app, dispose } = createPluginApp(
      "fixture",
      MANIFEST,
      (MANIFEST.contributes ?? null) as never,
    );
    app.registerHostAction({
      id: "fixture.open",
      titleKey: "title",
      kind: "open",
    } as never);
    app.registerHostProtocol({
      id: "fixture",
      titleKey: "title",
    } as never);

    const icons = [
      ...listHostActions().map((action) => action.icon as Icon),
      ...listHostProtocols()
        .filter((protocol) => protocol.id === "fixture")
        .map((protocol) => protocol.icon as Icon),
    ];
    expect(icons).toHaveLength(2);
    const { container } = drawAll(icons);
    expect(container.querySelectorAll(".lucide-puzzle")).toHaveLength(2);
    dispose();
  });

  it("keeps an optional icon empty when the plugin gave none", () => {
    expect(withIconBoundary("fixture", undefined)).toBeUndefined();
  });
});
