import { afterEach, describe, expect, it } from "vitest";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/host-metrics/index";
import { manifest as manifestJson } from "../../../../backend/features/host-metrics/manifest.js";
import featureStringsJson from "@/locales/en.json";
import indexSource from "@/features/host-metrics/index.tsx?raw";
const locales = featureStringsJson.features["host-metrics"];

const manifest = manifestJson as unknown as PluginManifest;

const declared = (views?: Array<{ id: string }>) =>
  (views ?? []).map((view) => view.id).sort();

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

describe(`${manifest.id} activate`, () => {
  it("activates and registers only views its manifest declares", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    const contributes = manifest.contributes as unknown as Record<
      string,
      Array<{ id: string }> | undefined
    >;
    const tabs = declared(contributes.tabs);
    // A rail panel may reuse one of the plugin's tab ids.
    const panels = [...declared(contributes.panels), ...tabs];
    const cards = declared(contributes.dashboardCards);
    for (const id of rendered.registered.tabs()) expect(tabs).toContain(id);
    for (const id of rendered.registered.panels()) expect(panels).toContain(id);
    for (const id of rendered.registered.dashboardCards()) {
      expect(cards).toContain(id);
    }
  });

  it("fills core's metric slots and offers disk usage to other plugins", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.slot("dashboard.hostRow")).toEqual([
      "host-metrics.dashboardHost",
    ]);
    expect(rendered.registered.slot("homepage.hostMetrics")).toEqual([
      "host-metrics.homepageHost",
    ]);
    expect(rendered.registered.actions()).toContain("host-metrics.disk");
    expect(rendered.registered.hostEditorSections()).toEqual(["host-metrics"]);
  });

  it("removes everything it registered on deactivate", async () => {
    const app = await renderWithApp(plugin, { manifest, locales });
    await app.deactivate();
    expect(app.registered.tabs()).toEqual([]);
    expect(app.registered.panels()).toEqual([]);
    expect(app.registered.railItems()).toEqual([]);
    expect(app.registered.hostActions()).toEqual([]);
    expect(app.registered.hostEditorSections()).toEqual([]);
    expect(app.registered.dashboardCards()).toEqual([]);
    expect(app.registered.settingsComponents()).toEqual([]);
    expect(app.registered.actions()).toEqual([]);
  });

  it("loads the metrics tab code only when a tab opens", () => {
    const staticImports = indexSource.match(
      /^import (?!type)[^;]*from "\.\/HostMetrics(Tab|App)";/gm,
    );
    expect(staticImports).toBeNull();
    expect(indexSource).toContain('lazy(() =>\n  import("./HostMetricsTab")');
  });
});
