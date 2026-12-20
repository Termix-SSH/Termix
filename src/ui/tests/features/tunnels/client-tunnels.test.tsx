import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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

const local = vi.hoisted(() => ({
  config: [] as unknown[],
  saveLocalConfig: vi.fn(async (config: unknown[]) => {
    local.config = config;
    return { success: true };
  }),
  startLocalTunnel: vi.fn(async () => ({ success: true })),
  stopLocalTunnel: vi.fn(async () => ({ success: true })),
  testLocalTunnel: vi.fn(async () => ({ success: true })),
}));

vi.mock("@/features/tunnels/c2s-local-api", () => ({
  setLocalC2S: () => {},
  localC2SAvailable: () => true,
  startLocalAutoStart: async () => {},
  onLocalStatuses: () => () => {},
  onLocalAuthPrompt: () => () => {},
  answerLocalAuth: async () => {},
  getLocalConfig: async () => local.config,
  getLocalStatuses: async () => ({}),
  getLocalPresetDefaultName: async () => "My laptop",
  saveLocalConfig: local.saveLocalConfig,
  startLocalTunnel: local.startLocalTunnel,
  stopLocalTunnel: local.stopLocalTunnel,
  testLocalTunnel: local.testLocalTunnel,
}));

Element.prototype.scrollIntoView ??= vi.fn();

const manifest = manifestJson as unknown as PluginManifest;

const webHost = {
  id: "7",
  name: "web",
  ip: "10.0.0.5",
  port: 22,
  username: "root",
  enableSsh: true,
  pluginSettings: { tunnels: { enableTunnel: true } },
};

const clientTunnel = {
  scope: "c2s",
  mode: "local",
  sourceHostId: 7,
  localAddress: "127.0.0.1",
  remoteAddress: "db.internal",
  sourcePort: 15432,
  endpointPort: 5432,
  maxRetries: 3,
  retryInterval: 10,
  autoStart: false,
};

function stubApi(): PluginApiClient {
  return {
    get: vi.fn(async (url: string) => ({
      data:
        url === "/saved"
          ? []
          : url === "/presets"
            ? [
                {
                  id: 1,
                  userId: "u",
                  name: "Office",
                  config: [clientTunnel, clientTunnel],
                  createdAt: "",
                  updatedAt: "",
                },
              ]
            : {},
    })),
    post: vi.fn(async () => ({ data: {} })),
    put: vi.fn(async () => ({ data: {} })),
    patch: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  } as PluginApiClient;
}

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
  resetSavedTunnels();
  vi.clearAllMocks();
  local.config = [];
});

async function open(api = stubApi()) {
  rendered = await renderWithApp(plugin, {
    manifest,
    locales,
    api,
    hosts: [webHost],
  });
  rendered.renderTab("tunnel", {});
  return api;
}

describe("desktop tunnels in the tunnels table", () => {
  it("lists them with a place column and starts one here", async () => {
    local.config = [clientTunnel];
    await open();
    const cell = await screen.findByText("db.internal:5432");
    const row = cell.closest("tr") as HTMLElement;
    expect(within(row).getByText(locales.screen.placeClient)).toBeTruthy();
    expect(screen.getByText(locales.screen.colPlace)).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: /^start$/i }));
    await waitFor(() => expect(local.startLocalTunnel).toHaveBeenCalled());
    expect(local.startLocalTunnel.mock.calls[0]).toEqual([
      expect.objectContaining({ sourceHostId: 7, sourcePort: 15432 }),
      0,
    ]);
  });

  it("adds a tunnel that runs on this computer", async () => {
    await open();
    await screen.findByText(locales.screen.empty);
    fireEvent.click(
      screen.getByRole("button", { name: locales.screen.addTunnel }),
    );
    fireEvent.click(await screen.findByLabelText(locales.screen.fieldPlace));
    fireEvent.click(
      (
        await screen.findAllByRole("option", {
          name: locales.screen.placeClient,
        })
      )[0],
    );
    fireEvent.click(screen.getByLabelText(locales.screen.fieldHost));
    fireEvent.click((await screen.findAllByRole("option", { name: "web" }))[0]);
    fireEvent.change(screen.getByLabelText(locales.screen.listenAddress), {
      target: { value: "127.0.0.1" },
    });
    fireEvent.change(screen.getByLabelText(locales.screen.sendHost), {
      target: { value: "db.internal" },
    });
    fireEvent.change(screen.getByLabelText(locales.screen.sendPort), {
      target: { value: "5432" },
    });
    expect(screen.getByTestId("tunnel-sentence").textContent).toBe(
      "127.0.0.1:8080 on this computer goes to db.internal:5432 through web.",
    );
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await waitFor(() => expect(local.saveLocalConfig).toHaveBeenCalled());
    expect(local.saveLocalConfig.mock.calls[0][0]).toEqual([
      expect.objectContaining({
        scope: "c2s",
        sourceHostId: 7,
        localAddress: "127.0.0.1",
        remoteAddress: "db.internal",
        endpointPort: 5432,
      }),
    ]);
  });

  it("loads a saved set after asking", async () => {
    await open();
    await screen.findByText(locales.screen.empty);
    fireEvent.pointerDown(
      screen.getByRole("button", { name: locales.screen.more }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: locales.screen.savedSets }),
    );
    expect(await screen.findByDisplayValue("My laptop")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Load" }));
    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Load" })).at(-1)!,
    );
    await waitFor(() => expect(local.saveLocalConfig).toHaveBeenCalled());
    expect(local.saveLocalConfig.mock.calls[0][0]).toHaveLength(2);
  });
});
