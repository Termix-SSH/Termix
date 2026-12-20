import { afterEach, describe, expect, it } from "vitest";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/import-export/index";
import { manifest as manifestJson } from "../../../../backend/features/import-export/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["import-export"];

const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

describe(`${manifest.id} activate`, () => {
  it("activates and deactivates without adding a tab or rail item", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.tabs()).toEqual([]);
    expect(rendered.registered.railItems()).toEqual([]);
  });
});
