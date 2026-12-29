import { afterEach, describe, expect, it } from "vitest";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import { manifest } from "../../../../backend/features/serial/manifest.js";
import * as serial from "@/features/serial";
import strings from "@/locales/en.json";
import "@/features";
import { hasFeatureFrontend } from "@/registry/feature-frontends";

let rendered: RenderedPluginApp | null = null;
afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

describe("the serial feature", () => {
  it("adds a session tab and nothing to the page menu or side list", async () => {
    expect(hasFeatureFrontend("serial")).toBe(true);
    rendered = await renderWithApp(serial, {
      manifest: manifest as unknown as PluginManifest,
      locales: strings.features.serial,
    });
    expect(rendered.registered.tabs()).toEqual(["serial"]);
    expect(rendered.registered.panels()).toEqual([]);
    expect(rendered.registered.dashboardCards()).toEqual([]);
  });
});
