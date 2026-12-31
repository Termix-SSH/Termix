import { afterEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { PluginApiClient } from "@/app-api";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/tunnels/index";
import { resetSavedTunnels } from "@/features/tunnels/saved-tunnels";
import { manifest as manifestJson } from "../../../../backend/features/tunnels/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["tunnels"];

const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
  resetSavedTunnels();
});

const savedTunnel = {
  scope: "s2s",
  mode: "local",
  sourcePort: 8080,
  endpointHost: "db",
  endpointPort: 5432,
  maxRetries: 3,
  retryInterval: 10,
  autoStart: false,
};

const webHost = {
  id: "7",
  name: "web",
  ip: "10.0.0.5",
  port: 22,
  username: "root",
  enableSsh: true,
  pluginSettings: { tunnels: { enableTunnel: true } },
};

function stubApi(): PluginApiClient {
  return {
    get: vi.fn(async (url: string) => ({
      data: url === "/saved" ? [{ hostId: 7, connections: [savedTunnel] }] : {},
    })),
    post: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: {} })),
    patch: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  } as unknown as PluginApiClient;
}

describe("tunnels cards", () => {
  it("lists every host's tunnels on the dashboard card", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: stubApi(),
      hosts: [webHost],
    });
    rendered.renderDashboardCard("tunnels");
    expect(await screen.findByText("127.0.0.1:8080 > db:5432")).toBeTruthy();
    expect(screen.getByText("web")).toBeTruthy();
  });

  it("has no start button on a host shared without edit access", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: stubApi(),
      hosts: [{ ...webHost, isShared: true, permissionLevel: "connect" }],
    });
    rendered.renderDashboardCard("tunnels");
    await screen.findByText("127.0.0.1:8080 > db:5432");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the host's tunnels in the host page tile", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: stubApi(),
      hosts: [webHost],
    });
    expect(rendered.registered.slot("host-page.tiles")).toHaveLength(1);
    rendered.renderSlot("host-page.tiles", { hostId: 7, isVisible: true });
    expect(await screen.findByText(/8080/)).toBeTruthy();
  });
});
