import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/sync/index";
import { setSyncStatus } from "@/features/sync/sync/status";
import { manifest as manifestJson } from "../../../../backend/features/sync/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["sync"];

const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

const site = {
  id: 1,
  name: "Berlin",
  baseUrl: "https://berlin.example.com",
  status: "ok",
  lastError: null,
  lastSeenAt: "2026-10-19T10:00:00.000Z",
  hostCount: 2,
};

function api(sites: unknown[]) {
  return {
    get: vi.fn(async (url: string) => {
      if (url === "/sites") return { data: { sites } };
      if (url === "/overview") {
        return {
          data: {
            sites: sites.length,
            reachable: sites.length,
            unreachable: 0,
            hosts: 2,
            online: 1,
            offline: 1,
          },
        };
      }
      return { data: { hosts: [] } };
    }),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  };
}

describe(`${manifest.id} activate`, () => {
  it("adds the account switcher, and the sites setting", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.slot("shell.accountSwitcher")).toEqual([
      "sync.accountSwitcher",
    ]);
    expect(rendered.registered.tabs()).toEqual([]);
    expect(rendered.registered.railItems().map((item) => item.id)).toEqual([
      "sync",
    ]);
    expect(rendered.registered.panels()).toEqual(["sync"]);
    expect(rendered.registered.onboardingSteps()).toEqual(["desktop"]);
  });

  it("shows an empty list of sites", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: api([]) as never,
    });
    rendered.renderSettingsComponent("sites");
    expect(await screen.findByText("No remote sites")).toBeTruthy();
  });

  it("lists sites with the roll up", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: api([site]) as never,
    });
    rendered.renderSettingsComponent("sites");
    await waitFor(() => expect(screen.getByText("Berlin")).toBeTruthy());
    expect(screen.getAllByText("Connected").length).toBeGreaterThan(1);
    expect(screen.getByText(/2 hosts/)).toBeTruthy();
  });
});

describe("the sync panel", () => {
  it("invites an unlinked desktop to link a server", async () => {
    const calls = {
      get: vi.fn(async (url: string) => ({
        data: url === "/link/status" ? { linked: false, entities: [] } : {},
      })),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    };
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: calls as never,
    });
    // Outside the desktop app nothing polls, so the status is handed in.
    setSyncStatus({ linked: false, entities: [] });
    rendered.renderPanel("sync");
    expect(await screen.findByText(locales.sync.unlinkedTitle)).toBeTruthy();
  });
});

describe("remote sites dashboard card", () => {
  it("shows how many sites answer", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      permissions: ["sync.sites"],
      api: api([site]) as never,
    });
    expect(rendered.registered.dashboardCards()).toEqual(["sync-sites"]);
    rendered.renderDashboardCard("sync-sites");
    expect(await screen.findByText("1 of 1 sites reachable")).toBeTruthy();
  });
});
