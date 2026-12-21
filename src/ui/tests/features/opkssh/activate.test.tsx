import { afterEach, describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as feature from "@/features/opkssh/index";
import { needsSignIn } from "@/features/opkssh/index";
import { redirectUri } from "@/features/opkssh/RedirectUriSetting";
import { manifest as manifestJson } from "../../../../backend/features/opkssh/manifest.js";
import featureStringsJson from "@/locales/en.json";

const locales = featureStringsJson.features.opkssh;
const strings = locales;
const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
});

describe("opkssh activate", () => {
  it("registers the terminal sign-in and the redirect URI setting", async () => {
    rendered = await renderWithApp(feature, { manifest, locales });
    expect(rendered.registered.settingsComponents()).toEqual(["redirectUri"]);
    expect(rendered.registered.slot("terminal.overlay")).toEqual([
      "opkssh.signIn",
    ]);
    await rendered.deactivate();
    expect(rendered.registered.settingsComponents()).toEqual([]);
    expect(rendered.registered.slot("terminal.overlay")).toEqual([]);
    rendered = null;
  });

  it("shows the redirect URI to register", async () => {
    rendered = await renderWithApp(feature, { manifest, locales });
    rendered.renderSettingsComponent("redirectUri");
    expect(
      await screen.findByText(
        `${window.location.origin}/plugin-api/opkssh/callback`,
      ),
    ).toBeTruthy();
    expect(screen.getByText(strings.settings.redirectUri.label)).toBeTruthy();
  });
});

describe("needsSignIn", () => {
  it("mounts only for hosts that use it or go through a jump host", () => {
    expect(needsSignIn({ host: { authType: "opkssh" } })).toBe(true);
    expect(
      needsSignIn({ host: { authType: "key", jumpHosts: [{ hostId: 2 }] } }),
    ).toBe(true);
    expect(needsSignIn({ host: { authType: "password", jumpHosts: [] } })).toBe(
      false,
    );
    expect(needsSignIn({})).toBe(false);
  });
});

describe("redirectUri", () => {
  it("names the callback on this server", () => {
    expect(redirectUri()).toBe(
      `${window.location.origin}/plugin-api/opkssh/callback`,
    );
  });

  it("names the embedded backend in the desktop app", () => {
    (window as unknown as { electronAPI: unknown }).electronAPI = {
      isElectron: true,
      backendPort: 30123,
    };
    expect(redirectUri()).toBe(
      "http://127.0.0.1:30123/plugin-api/opkssh/callback",
    );
  });
});
