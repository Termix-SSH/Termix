import { afterEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/remote-desktop/index";
import { manifest as manifestJson } from "../../../../backend/features/remote-desktop/manifest.js";
import coreStrings from "@/locales/en.json";
const locales = coreStrings.features["remote-desktop"];

const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

function statusApi(status: string, enabled = true) {
  return {
    get: async () => ({
      data: {
        enabled,
        guacd: { status, host: "guacd", port: 4822 },
      },
    }),
  } as never;
}

describe("guacd onboarding step", () => {
  it("adds an admin setup step while remote desktop is on", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: statusApi("connected"),
    });
    await vi.waitFor(() =>
      expect(rendered!.registered.onboardingSteps()).toEqual(["guacd"]),
    );
  });

  it("adds no step while an admin has turned remote desktop off", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: statusApi("disconnected", false),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rendered.registered.onboardingSteps()).toEqual([]);
  });

  it("says where guacd answers", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: statusApi("connected"),
    });
    await vi.waitFor(() =>
      expect(rendered!.registered.onboardingSteps()).toEqual(["guacd"]),
    );
    const step = rendered.renderOnboardingStep("guacd");
    expect(
      await screen.findByText("guacd is running at guacd:4822"),
    ).toBeTruthy();
    expect(step.canContinue()).toBe(true);
    expect(await step.next()).toBe(true);
  });

  it("explains what to do when guacd is missing, without blocking", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: statusApi("disconnected"),
    });
    await vi.waitFor(() =>
      expect(rendered!.registered.onboardingSteps()).toEqual(["guacd"]),
    );
    const step = rendered.renderOnboardingStep("guacd");
    expect(
      await screen.findByText("guacd is not answering at guacd:4822"),
    ).toBeTruthy();
    expect(screen.getByText(/guacamole\/guacd/)).toBeTruthy();
    expect(step.canContinue()).toBe(true);
  });

  it("asks again while the backend starts and adds no step for the built-in engine", async () => {
    let calls = 0;
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: {
        get: async () => {
          calls++;
          // The plugin process answers 503 for a moment after it is turned on.
          if (calls === 1) throw new Error("Request failed with status 503");
          return {
            data: {
              enabled: true,
              engine: "builtin",
              guacd: { status: "connected", host: "builtin", port: 0 },
            },
          };
        },
      } as never,
    });
    await vi.waitFor(() => expect(calls).toBe(2), { timeout: 3000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rendered.registered.onboardingSteps()).toEqual([]);
  });

  it("says there is nothing to set up when the engine is built in", async () => {
    let builtin = false;
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: {
        get: async () => ({
          data: builtin
            ? {
                enabled: true,
                engine: "builtin",
                guacd: { status: "connected", host: "builtin", port: 0 },
              }
            : {
                enabled: true,
                engine: "guacd",
                guacd: { status: "disconnected", host: "guacd", port: 4822 },
              },
        }),
      } as never,
    });
    await vi.waitFor(() =>
      expect(rendered!.registered.onboardingSteps()).toEqual(["guacd"]),
    );
    builtin = true;
    const step = rendered.renderOnboardingStep("guacd");
    expect(
      await screen.findByText(locales.onboarding.guacdBuiltin),
    ).toBeTruthy();
    expect(screen.queryByText(locales.onboarding.guacdIntro)).toBeNull();
    expect(step.canContinue()).toBe(true);
  });
});
