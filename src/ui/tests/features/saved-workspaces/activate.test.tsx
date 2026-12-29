import { afterEach, expect, it } from "vitest";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import { manifest as featureManifest } from "../../../../backend/features/saved-workspaces/manifest.js";
import * as feature from "@/features/saved-workspaces/index";
import strings from "@/locales/en.json";

const manifest = featureManifest as unknown as PluginManifest;
let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

it("shows up in the menus, the palette and the key bindings", async () => {
  rendered = await renderWithApp(feature, {
    manifest,
    locales: strings.features["saved-workspaces"],
  });
  const { registered } = rendered;
  expect(registered.slot("shell.tabsMenu")).toEqual(["saved-workspaces.show"]);
  expect(registered.slot("shell.overlay")).toEqual([
    "saved-workspaces.overlay",
  ]);
  expect(registered.paletteGroups()).toEqual(["saved-workspaces"]);
  // The server only takes bindings of actions the manifest names.
  const declared = manifest.contributes?.keybindingActions?.map(({ id }) => id);
  expect([...registered.keybindingActions()].sort()).toEqual(
    [...(declared ?? [])].sort(),
  );
});
