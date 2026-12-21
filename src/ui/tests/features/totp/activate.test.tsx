import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import * as plugin from "@/features/totp/index";
import { manifest } from "../../../../backend/features/totp/manifest";
import en from "@/locales/en.json";

const locales = en.features["totp"];

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

describe(`${manifest.id} activate`, () => {
  it("registers the second factor with an enrolment section", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.secondFactors()).toEqual(["totp"]);
  });

  it("shows the enrolment state from the plugin API", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: {
        get: vi.fn(async () => ({ data: { enabled: true } })),
      } as never,
    });
    rendered.renderEnrollment("totp");
    expect(await screen.findByText(locales.enrollment.on)).toBeTruthy();
    expect(screen.getByText(locales.enrollment.addDevice)).toBeTruthy();
  });

  it("starts setup and shows the QR code", async () => {
    const post = vi.fn(async () => ({
      data: { secret: "JBSWY3DPEHPK3PXP", qr_code: "data:image/png;base64,x" },
    }));
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: {
        get: vi.fn(async () => ({ data: { enabled: false } })),
        post,
      } as never,
    });
    rendered.renderEnrollment("totp");
    fireEvent.click(await screen.findByText(locales.enrollment.enable));
    expect(await screen.findByText("JBSWY3DPEHPK3PXP")).toBeTruthy();
    expect(post).toHaveBeenCalledWith("setup", {});
  });

  it("removes the factor on deactivate", async () => {
    const app = await renderWithApp(plugin, { manifest, locales });
    await app.deactivate();
    expect(app.registered.secondFactors()).toEqual([]);
  });
});
