import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginApiClient } from "@/app-api";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/remote-desktop/index";
import { manifest as manifestJson } from "../../../../backend/features/remote-desktop/manifest.js";
import coreStrings from "@/locales/en.json";
const locales = coreStrings.features["remote-desktop"];

const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  cleanup();
  await rendered?.deactivate();
  rendered = null;
});

async function renderSection(settings: Record<string, unknown>) {
  const updateForm = vi.fn();
  rendered = await renderWithApp(plugin, {
    manifest,
    locales,
    permissions: ["remote-desktop.sessions"],
    api: {
      get: vi.fn(async () => ({ data: { enabled: true } })),
    } as unknown as PluginApiClient,
  });
  await waitFor(() =>
    expect(rendered!.registered.hostEditorSections()).toContain("rdp"),
  );
  rendered!.renderHostEditorSection("rdp", {
    form: {
      pluginSettings: { "remote-desktop": settings },
      protocolAuth: {},
    },
    protocols: { enableRdp: true },
    updateForm,
  });
  return updateForm;
}

describe("RDP host editor", () => {
  it("offers automatic reconnection in connection settings", async () => {
    const updateForm = await renderSection({ enableRdp: true });
    expect(await screen.findByText("Automatically reconnect RDP")).toBeTruthy();
    expect(
      screen.getByText(
        /avoid interrupting sessions opened from another client/,
      ),
    ).toBeTruthy();
    const row = screen
      .getByText("Automatically reconnect RDP")
      .closest("[data-setting-row]")!;
    const toggle = within(row as HTMLElement).getByRole("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    const patch = updateForm.mock.calls[0][0];
    expect(
      patch({ pluginSettings: { "remote-desktop": { enableRdp: true } } }),
    ).toEqual({
      pluginSettings: {
        "remote-desktop": { enableRdp: true, rdpAutoReconnect: false },
      },
    });
  });

  it("renders a saved opt-out as off", async () => {
    await renderSection({ enableRdp: true, rdpAutoReconnect: false });
    const row = (
      await screen.findByText("Automatically reconnect RDP")
    ).closest("[data-setting-row]")!;
    expect(
      within(row as HTMLElement)
        .getByRole("switch")
        .getAttribute("aria-checked"),
    ).toBe("false");
  });
});
