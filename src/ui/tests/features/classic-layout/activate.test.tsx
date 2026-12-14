import { afterEach, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import { usePluginComponent } from "@/app-api";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/classic-layout/index";
import { manifest as manifestJson } from "../../../../backend/features/classic-layout/manifest";
import en from "@/locales/en.json";

const manifest = manifestJson as unknown as PluginManifest;
const locales = en.features["classic-layout"];

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

describe(`${manifest.id} activate`, () => {
  it("registers no layout: the shell draws it directly", () => {
    expect(manifest.contributes?.layouts).toBeUndefined();
    expect(manifest.capabilities).not.toContain("ui:layout");
  });

  it("registers the Dashboard, Manage, Settings and frame page tab types", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.tabs().sort()).toEqual([
      "add-host",
      "connections",
      "credentials",
      "dashboard",
      "host-defaults",
      "host-edit",
      "host-manager",
      "host-overview",
      "hosts",
      "quick-connect",
      "settings",
    ]);
  });

  it("takes over the preset and appearance steps and adds host rows", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.onboardingSteps().sort()).toEqual([
      "appearance",
      "host-rows",
      "preset",
    ]);
  });

  it("offers the host list and the Dashboard to other plugins", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    for (const id of ["classic-layout.hostTree", "classic-layout.dashboard"]) {
      const { result } = renderHook(() => usePluginComponent(id));
      expect(result.current).toBeTruthy();
    }
  });

  it("takes everything back when it is turned off", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    await rendered.deactivate();
    rendered = null;
    const { result } = renderHook(() =>
      usePluginComponent("classic-layout.hostTree"),
    );
    expect(result.current).toBeUndefined();
  });

  it("declares every tab it registers", () => {
    expect(manifest.contributes?.tabs?.map((tab) => tab.id).sort()).toEqual([
      "add-host",
      "connections",
      "credentials",
      "dashboard",
      "host-defaults",
      "host-edit",
      "host-manager",
      "host-overview",
      "hosts",
      "quick-connect",
      "settings",
    ]);
  });
});
