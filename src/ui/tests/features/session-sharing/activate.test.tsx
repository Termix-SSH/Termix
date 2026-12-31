import { afterEach, describe, expect, it, vi } from "vitest";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import { manifest as manifestJson } from "../../../../backend/features/session-sharing/manifest.js";
import strings from "@/locales/en.json";

const allow = vi.hoisted(() => vi.fn());
vi.mock("@/features/session-sharing/sharing-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  allowSharing: allow,
}));
import * as feature from "@/features/session-sharing/index";

const manifest = manifestJson as unknown as PluginManifest;
const locales = strings.features["session-sharing"];
let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
  allow.mockClear();
});

describe("session sharing in the app", () => {
  it("only adds the tab a shared session opens in", async () => {
    rendered = await renderWithApp(feature, {
      manifest,
      locales,
      permissions: ["session-sharing.use"],
    });
    expect(rendered.registered.tabs()).toEqual(["shared"]);
    expect(rendered.registered.panels()).toEqual([]);
    expect(rendered.registered.dashboardCards()).toEqual([]);
    await vi.waitFor(() => expect(allow).toHaveBeenCalledWith(true));
    await rendered.deactivate();
    rendered = null;
    expect(allow).toHaveBeenLastCalledWith(false);
  });

  it("never turns sharing on for a guest", async () => {
    rendered = await renderWithApp(feature, { manifest, locales, guest: true });
    expect(rendered.registered.tabs()).toEqual(["shared"]);
    expect(allow).not.toHaveBeenCalled();
  });
});
