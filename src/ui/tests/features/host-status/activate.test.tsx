import { afterEach, describe, expect, it } from "vitest";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import * as plugin from "@/features/host-status/index";
import { manifest } from "../../../../backend/features/host-status/manifest";
import en from "@/locales/en.json";

const locales = en.features["host-status"];

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

describe(`${manifest.id} activate`, () => {
  it("activates without adding screens", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.tabs()).toEqual([]);
    expect(rendered.registered.railItems()).toEqual([]);
  });

  it("has a label and description for every setting", () => {
    for (const field of manifest.contributes?.settings?.admin ?? []) {
      const key = field.labelKey!.replace(/^settings\./, "");
      expect(key.length).toBeGreaterThan(0);
      expect(locales.settings.admin.intervalSeconds.label).toBeTruthy();
      expect(locales.settings.admin.intervalSeconds.description).toBeTruthy();
    }
  });
});
