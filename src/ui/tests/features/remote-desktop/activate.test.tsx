import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

const declared = (views?: Array<{ id: string }>) =>
  (views ?? []).map((view) => view.id).sort();

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

describe(`${manifest.id} activate`, () => {
  it("activates and registers only views its manifest declares", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    const contributes = manifest.contributes as unknown as Record<
      string,
      Array<{ id: string }> | undefined
    >;
    const tabs = declared(contributes.tabs);
    // A rail panel may reuse one of the plugin's tab ids.
    const panels = [...declared(contributes.panels), ...tabs];
    const cards = declared(contributes.dashboardCards);
    for (const id of rendered.registered.tabs()) expect(tabs).toContain(id);
    for (const id of rendered.registered.panels()) expect(panels).toContain(id);
    for (const id of rendered.registered.dashboardCards()) {
      expect(cards).toContain(id);
    }
  });

  it("shows the open remote sessions on its dashboard card", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      permissions: ["remote-desktop.sessions"],
      hosts: [{ id: "1", name: "desk", ip: "10.0.0.1", port: 3389 }],
      api: {
        get: vi.fn(async () => ({
          data: [
            {
              id: "g1",
              hostId: 1,
              hostName: "desk",
              protocol: "rdp",
              openedAt: 0,
            },
          ],
        })),
      } as never,
    });
    expect(rendered.registered.dashboardCards()).toEqual(["remote-sessions"]);
    rendered.renderDashboardCard("remote-sessions");
    expect(await screen.findByText("desk")).toBeTruthy();
    expect(screen.getByText("RDP")).toBeTruthy();
  });

  it("removes everything it registered on deactivate", async () => {
    const app = await renderWithApp(plugin, { manifest, locales });
    await app.deactivate();
    expect(app.registered.tabs()).toEqual([]);
    expect(app.registered.panels()).toEqual([]);
    expect(app.registered.railItems()).toEqual([]);
    expect(app.registered.hostActions()).toEqual([]);
    expect(app.registered.hostProtocols()).toEqual([]);
    expect(app.registered.hostEditorSections()).toEqual([]);
    expect(app.registered.dashboardCards()).toEqual([]);
    expect(app.registered.settingsComponents()).toEqual([]);
    expect(app.registered.actions()).toEqual([]);
  });

  it("adds every protocol to the host form while turned on", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: { get: async () => ({ data: { enabled: true } }) } as never,
    });
    await vi.waitFor(() =>
      expect(rendered!.registered.hostProtocols().sort()).toEqual([
        "ard",
        "moonlight",
        "rdp",
        "rustdesk",
        "telnet",
        "vnc",
      ]),
    );
    expect(rendered.registered.hostActions().map((a) => a.id)).toEqual(
      expect.arrayContaining([
        "rdp",
        "vnc",
        "ard",
        "rustdesk",
        "moonlight",
        "telnet",
      ]),
    );
  });

  it("lists RustDesk and Moonlight only on a host saved with them", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: { get: async () => ({ data: { enabled: true } }) } as never,
    });
    await vi.waitFor(() =>
      expect(rendered!.registered.hostProtocols().length).toBeGreaterThan(0),
    );
    expect(rendered.registered.tabs()).toEqual(
      expect.arrayContaining(["rustdesk", "moonlight"]),
    );
    const ids = (settings: Record<string, unknown>) =>
      rendered!.registered
        .hostActionsFor({
          id: "1",
          pluginSettings: { "remote-desktop": settings },
        })
        .map((a) => a.id);
    expect(ids({ enableRustdesk: true })).toContain("rustdesk");
    expect(ids({})).not.toContain("rustdesk");
    // As 26.12 saved it.
    expect(ids({ enableMoonlight: true })).toContain("moonlight");
    expect(ids({})).not.toContain("moonlight");
  });

  it("offers no way in while an admin has turned it off", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: { get: async () => ({ data: { enabled: false } }) } as never,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rendered.registered.hostProtocols()).toEqual([]);
    expect(rendered.registered.hostActions()).toEqual([]);
  });
});
