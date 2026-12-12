import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/look-api", () => ({
  getLook: vi.fn(async () => {
    throw new Error("no server");
  }),
  saveUserTheme: vi.fn(),
  saveDefaultLook: vi.fn(),
}));

import type { PluginSummary } from "@/api/plugins-api";
import { hasFeatureFrontend, importFeatureFrontend } from "@/features";
import { featureStrings } from "@/i18n/i18n";
import {
  configurePluginLoader,
  isPluginFrontendActive,
  resetPluginLoader,
  syncPlugins,
} from "@/plugin-host/loader";
import { resetPluginStore } from "@/plugin-host/plugin-store";
import {
  getLoginMethodUI,
  getSecondFactorUI,
} from "@/plugin-host/auth-registry";
import { resetLook } from "@/look/theme-choice";
import en from "@/locales/en.json";

function builtIn(id: string): PluginSummary {
  return {
    id,
    name: id,
    version: "27.1.0",
    enabled: true,
    state: "active",
    frontend: true,
    css: true,
    builtIn: true,
    contributes: {},
  } as PluginSummary;
}

let plugins: PluginSummary[] = [];

beforeEach(() => {
  plugins = [];
  configurePluginLoader({ fetchPlugins: async () => plugins });
});

afterEach(async () => {
  await resetPluginLoader();
  resetLook();
  resetPluginStore();
  document.head
    .querySelectorAll('link[rel="stylesheet"]')
    .forEach((link) => link.remove());
});

describe("built-in feature frontends", () => {
  it("knows each built-in feature and refuses other ids", async () => {
    expect(hasFeatureFrontend("totp")).toBe(true);
    expect(hasFeatureFrontend("webauthn")).toBe(true);
    expect(hasFeatureFrontend("host-status")).toBe(true);
    expect(hasFeatureFrontend("docker")).toBe(true);
    expect(hasFeatureFrontend("example-tool")).toBe(false);
    await expect(importFeatureFrontend("example-tool")).rejects.toThrow(
      /No built-in feature/,
    );
  });

  it("loads from the app bundle and registers through the same registries", async () => {
    plugins = [builtIn("totp"), builtIn("webauthn"), builtIn("host-status")];
    await syncPlugins();

    expect(isPluginFrontendActive("totp")).toBe(true);
    expect(isPluginFrontendActive("webauthn")).toBe(true);
    expect(isPluginFrontendActive("host-status")).toBe(true);
    expect(getSecondFactorUI("totp")).toMatchObject({ pluginId: "totp" });
    expect(getSecondFactorUI("security-key")).toMatchObject({
      pluginId: "webauthn",
    });
    expect(getLoginMethodUI("passkey")).toMatchObject({ pluginId: "webauthn" });
    // No plugin stylesheet: built-ins use core's styles.
    expect(document.head.querySelector('link[rel="stylesheet"]')).toBeNull();
  });

  it("drops what a built-in registered when the loader stops", async () => {
    plugins = [builtIn("totp")];
    await syncPlugins();
    expect(getSecondFactorUI("totp")).toBeDefined();
    await resetPluginLoader();
    expect(getSecondFactorUI("totp")).toBeUndefined();
  });
});

describe("featureStrings", () => {
  it("reads a feature's strings from core's own locale file", async () => {
    const strings = (en as { features: Record<string, unknown> }).features;
    expect(await featureStrings("totp", "en")).toEqual(strings.totp);
    expect(await featureStrings("webauthn", "en")).toEqual(strings.webauthn);
  });

  it("reads a translation and gives nothing for unknown ids or files", async () => {
    const german = (await featureStrings("totp", "de_DE")) as Record<
      string,
      unknown
    > | null;
    expect(german && typeof german.title).toBe("string");
    expect(await featureStrings("example-tool", "en")).toBeNull();
    expect(await featureStrings("totp", "xx_XX")).toBeNull();
  });
});
