import { afterEach, describe, expect, it } from "vitest";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/homepage/index";
import { manifest as manifestJson } from "../../../../backend/features/homepage/manifest.js";
import en from "@/locales/en.json";
const locales = en.features.homepage;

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
    const cards = declared(contributes.dashboardCards);
    for (const id of rendered.registered.tabs()) expect(tabs).toContain(id);
    for (const id of rendered.registered.dashboardCards()) {
      expect(cards).toContain(id);
    }
  });

  it("keeps the homepage tab for saved tabs and links, with no second view", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.tabs()).toEqual(["homepage"]);
    expect(rendered.registered.slot("dashboard.secondaryView")).toEqual([]);
  });

  it("registers the service links card", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.dashboardCards()).toEqual(["service_links"]);
  });

  it("removes everything it registered on deactivate", async () => {
    const app = await renderWithApp(plugin, { manifest, locales });
    await app.deactivate();
    expect(app.registered.tabs()).toEqual([]);
    expect(app.registered.dashboardCards()).toEqual([]);
    expect(app.registered.actions()).toEqual([]);
  });
});
