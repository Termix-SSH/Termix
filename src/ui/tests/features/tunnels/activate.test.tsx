import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { PluginApiClient } from "@termix-ssh/plugin-sdk/frontend";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "@termix-ssh/plugin-sdk/testing";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import * as plugin from "@/features/tunnels/index";
import { manifest as manifestJson } from "../../../../backend/features/tunnels/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["tunnels"];

const manifest = manifestJson as unknown as PluginManifest;

const declared = (views?: Array<{ id: string }>) =>
  (views ?? []).map((view) => view.id).sort();

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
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

function stubApi(overrides: Partial<PluginApiClient> = {}): PluginApiClient {
  return {
    get: vi.fn(async (url: string) => ({
      data: url === "/saved" ? [{ hostId: 7, connections: [savedTunnel] }] : {},
    })),
    post: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: {} })),
    patch: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
    ...overrides,
  } as PluginApiClient;
}

describe(`${manifest.id} activate`, () => {
  it("registers only views its manifest declares", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: stubApi(),
    });
    const contributes = manifest.contributes as unknown as Record<
      string,
      Array<{ id: string }> | undefined
    >;
    const tabs = declared(contributes.tabs);
    const panels = [...declared(contributes.panels), ...tabs];
    expect(rendered.registered.tabs()).toEqual(["tunnel"]);
    for (const id of rendered.registered.panels()) expect(panels).toContain(id);
    expect(rendered.registered.hostEditorSections()).toEqual(["tunnels"]);
    expect(rendered.registered.hostActions()).toEqual([
      expect.objectContaining({ id: "tunnel", tabType: "tunnel" }),
    ]);
    expect(rendered.registered.actions().sort()).toEqual([
      "tunnels.open",
      "tunnels.openView",
    ]);
    expect(rendered.registered.dashboardCards()).toEqual(["tunnels"]);
    expect(rendered.registered.slot("tab.menu")).toEqual([]);
    expect(rendered.registered.slot("dashboard.counters")).toEqual([
      "tunnels.open",
    ]);
    const rail = rendered.registered.railItems();
    expect(rail.map((item) => item.id).sort()).toEqual([
      "port-forwarding",
      "tunnel",
    ]);
    for (const item of rail) {
      expect(item).toMatchObject({ permission: "tunnels.use" });
    }
  });

  it("removes everything it registered on deactivate", async () => {
    const app = await renderWithApp(plugin, {
      manifest,
      locales,
      api: stubApi(),
    });
    await app.deactivate();
    expect(app.registered.tabs()).toEqual([]);
    expect(app.registered.panels()).toEqual([]);
    expect(app.registered.railItems()).toEqual([]);
    expect(app.registered.hostActions()).toEqual([]);
    expect(app.registered.hostEditorSections()).toEqual([]);
    expect(app.registered.actions()).toEqual([]);
  });
});

describe("tunnel tab", () => {
  it("lists a host's saved tunnels and starts one by name through the plugin api", async () => {
    const api = stubApi();
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api,
      hosts: [webHost],
    });

    rendered.renderTab("tunnel", { host: webHost });
    expect(await screen.findByText("db:5432")).toBeTruthy();

    // "tunnels.start" is still a core string, reached through the fallback.
    fireEvent.click(screen.getByText(/start/i));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        "/connect",
        expect.objectContaining({
          name: "7::0::web::8080::db::5432",
          sourceHostId: 7,
          tunnelIndex: 0,
          endpointHost: "db",
        }),
      ),
    );
  });
});

describe("host editor section", () => {
  it("switches tunnels on for the host, off by default", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: stubApi(),
    });
    let form: Record<string, unknown> = { name: "web" };
    const updateForm = vi.fn(
      (
        patch: (current: Record<string, unknown>) => Record<string, unknown>,
      ) => {
        form = patch(form);
      },
    );

    rendered.renderHostEditorSection("tunnels", {
      form,
      setField: vi.fn(),
      updateForm,
      protocols: { ssh: true },
    });
    expect(screen.getByText(locales.hosts.tunnelsMoved)).toBeTruthy();
    expect(screen.queryByText(locales.hosts.addTunnelBtn)).toBeNull();

    fireEvent.click(screen.getByRole("switch"));
    const settings = (form.pluginSettings as Record<string, unknown>)
      .tunnels as { enableTunnel: boolean };
    expect(settings.enableTunnel).toBe(true);
  });

  it("is off unless a host or its defaults turn it on", () => {
    const host = manifest.contributes?.settings?.host as {
      enableKey?: string;
      enableDefault?: boolean;
    };
    expect(host.enableKey).toBe("enableTunnel");
    expect(host.enableDefault).toBeFalsy();
  });
});
