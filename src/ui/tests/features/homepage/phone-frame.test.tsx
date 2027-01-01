// The pages phones open from core. The phone app refuses to start one that
// registers a view the built in manifest does not declare.
import { describe, expect, it } from "vitest";
import {
  renderWithApp,
  type FrontendPluginModule,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import { manifest as homepage } from "../../../../backend/features/homepage/manifest.js";
import { manifest as alerts } from "../../../../backend/features/alerts/manifest.js";

describe("phone pages", () => {
  it.each([
    ["homepage", homepage],
    ["alerts", alerts],
  ])("%s starts with the built in manifest", async (id, manifest) => {
    // Their own tsconfig type checks them, so the path stays out of this one.
    const frame = (await import(
      `../../../../../phone-frames/${id}/src/frontend/index.tsx`
    )) as FrontendPluginModule;
    const app = await renderWithApp(frame, {
      manifest: manifest as unknown as PluginManifest,
    });
    expect(app.registered.tabs()).toEqual([id]);
    await app.deactivate();
  });
});
