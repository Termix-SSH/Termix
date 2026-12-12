import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { PluginApiClient } from "@termix-ssh/plugin-sdk/frontend";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "@termix-ssh/plugin-sdk/testing";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import * as plugin from "@/features/alerts/index";
import { manifest as manifestJson } from "../../../../backend/features/alerts/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["alerts"];

const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

const ITEMS = [
  {
    id: 2,
    source: "acme-ssl",
    category: "acme-ssl.renewal_failed",
    severity: "critical",
    title: "Certificate renewal failed",
    body: "rate limited",
    link: null,
    context: null,
    deliveries: [{ channelId: 1, name: "pager", ok: false, error: "HTTP 500" }],
    readAt: null,
    createdAt: new Date().toISOString(),
  },
  {
    id: 1,
    source: "termix",
    category: "termix.announcement",
    severity: "info",
    title: "Termix 2.9 is out",
    body: null,
    link: { url: "https://termix.site" },
    context: { actionText: "Read more" },
    deliveries: null,
    readAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: 3,
    source: "termix",
    category: "termix.announcement",
    severity: "info",
    title: "Plugins are here",
    body: "Try the **new** tab.",
    link: { url: "https://termix.site/blog" },
    context: {
      announcementId: "plugins",
      display: "inbox",
      actions: [
        { label: "Open settings", tab: "settings" },
        { label: "Read the post", url: "https://termix.site/blog" },
      ],
    },
    deliveries: null,
    readAt: null,
    createdAt: "2026-01-02T00:00:00.000Z",
  },
];

function stubApi() {
  const calls: Array<[string, string, unknown?]> = [];
  const api = {
    get: vi.fn(async (url: string) => {
      calls.push(["GET", url]);
      if (url.startsWith("/items"))
        return { data: { items: ITEMS, unread: 1 } };
      if (url === "/unread") return { data: { count: 1 } };
      return { data: [] };
    }),
    post: vi.fn(async (url: string, body?: unknown) => {
      calls.push(["POST", url, body]);
      return { data: { count: 0 } };
    }),
    delete: vi.fn(async (url: string) => {
      calls.push(["DELETE", url]);
      return { data: { success: true } };
    }),
    put: vi.fn(),
    patch: vi.fn(),
  } as unknown as PluginApiClient;
  return { api, calls };
}

describe(`${manifest.id} activate`, () => {
  it("registers a footer rail item, its panel and tab, the popups and its actions", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });

    expect(rendered.registered.railItems()).toEqual([
      expect.objectContaining({ id: "alerts", permission: "alerts.use" }),
    ]);
    expect(rendered.registered.panels()).toEqual(["alerts"]);
    expect(rendered.registered.tabs()).toEqual(["alerts"]);
    expect(rendered.registered.slot("shell.overlay")).toEqual([
      "alerts.toaster",
    ]);
    expect(rendered.registered.actions().sort()).toEqual([
      "alerts.open",
      "alerts.openChannels",
    ]);
  });

  it("opens the tab from its actions", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    await rendered.app.invokeAction("alerts.openChannels");
    expect(rendered.shellCalls).toContainEqual({
      method: "openSingletonTab",
      args: ["alerts"],
    });
  });

  it("removes everything it registered on deactivate", async () => {
    const app = await renderWithApp(plugin, { manifest, locales });
    await app.deactivate();
    expect(app.registered.tabs()).toEqual([]);
    expect(app.registered.panels()).toEqual([]);
    expect(app.registered.railItems()).toEqual([]);
    expect(app.registered.actions()).toEqual([]);
    expect(app.registered.slot("shell.overlay")).toEqual([]);
  });
});

describe("the alerts dashboard card", () => {
  it("shows the inbox to users who may use alerts", async () => {
    const { api } = stubApi();
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api,
      permissions: ["alerts.use"],
    });
    expect(rendered.registered.dashboardCards()).toEqual(["alerts-inbox"]);
    const card = rendered.renderDashboardCard("alerts-inbox");
    await waitFor(() =>
      expect(card.textContent).toContain("Certificate renewal failed"),
    );
  });

  it("shows a note without the permission", async () => {
    const { api } = stubApi();
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api,
      permissions: [],
    });
    const card = rendered.renderDashboardCard("alerts-inbox");
    expect(card.textContent).toContain(locales.card.denied);
  });
});

describe("the alerts panel", () => {
  it("lists alerts, flags a failed delivery and marks one read", async () => {
    const { api, calls } = stubApi();
    rendered = await renderWithApp(plugin, { manifest, locales, api });

    const panel = rendered.renderPanel("alerts", { active: true });
    await waitFor(() =>
      expect(panel.textContent).toContain("Certificate renewal failed"),
    );
    expect(panel.textContent).toContain("Termix 2.9 is out");
    expect(panel.textContent).toContain("1 channel failed");
    expect(panel.textContent).toContain("Read more");

    fireEvent.click(panel.querySelector('[aria-label="Mark as read"]')!);
    await waitFor(() =>
      expect(calls).toContainEqual([
        "POST",
        "/items/read",
        { ids: [2], read: true },
      ]),
    );
  });

  it("shows an announcement's buttons and Markdown body", async () => {
    const { api, calls } = stubApi();
    rendered = await renderWithApp(plugin, { manifest, locales, api });

    const panel = rendered.renderPanel("alerts", { active: true });
    await waitFor(() =>
      expect(panel.textContent).toContain("Plugins are here"),
    );
    expect(panel.querySelector("strong")?.textContent).toBe("new");
    const post = within(panel).getByRole("link", { name: /Read the post/ });
    expect(post.getAttribute("href")).toBe("https://termix.site/blog");

    fireEvent.click(
      within(panel).getByRole("button", { name: "Open settings" }),
    );
    expect(rendered.shellCalls).toContainEqual({
      method: "openSingletonTab",
      args: ["settings"],
    });
    await waitFor(() =>
      expect(calls).toContainEqual([
        "POST",
        "/items/read",
        { ids: [3], read: true },
      ]),
    );
  });

  it("deletes an alert", async () => {
    const { api, calls } = stubApi();
    rendered = await renderWithApp(plugin, { manifest, locales, api });

    const panel = rendered.renderPanel("alerts", { active: true });
    await waitFor(() =>
      expect(panel.textContent).toContain("Certificate renewal failed"),
    );
    fireEvent.click(panel.querySelectorAll('[aria-label="Delete"]')[0]);
    const prompt = await screen.findByRole("alertdialog");
    fireEvent.click(within(prompt).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls).toContainEqual(["DELETE", "/items/2"]));
    await waitFor(() =>
      expect(panel.textContent).not.toContain("Certificate renewal failed"),
    );
  });
});

describe("the alert feed homepage widget", () => {
  it("registers under the 2.8 widget id", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.extensions("homepage.widgets")).toEqual([
      "alert_feed",
    ]);
  });

  it("shows unread alerts and marks one read", async () => {
    const { api, calls } = stubApi();
    rendered = await renderWithApp(plugin, { manifest, locales, api });
    const view = rendered.renderExtension(
      "homepage.widgets",
      "alert_feed",
      "view",
      {
        widget: { title: null },
        config: { maxItems: 5, showRead: false },
      },
    );
    await waitFor(() =>
      expect(view.textContent).toContain("Certificate renewal failed"),
    );
    expect(calls).toContainEqual(["GET", "/items?unread=true&limit=5"]);
    fireEvent.click(view.querySelector('[title="Mark as read"]')!);
    await waitFor(() =>
      expect(calls).toContainEqual([
        "POST",
        "/items/read",
        { ids: [2], read: true },
      ]),
    );
  });

  it("reads the 2.8 showAcknowledged option", async () => {
    const { api, calls } = stubApi();
    rendered = await renderWithApp(plugin, { manifest, locales, api });
    rendered.renderExtension("homepage.widgets", "alert_feed", "view", {
      widget: {},
      config: { maxItems: 3, showAcknowledged: true },
    });
    await waitFor(() =>
      expect(calls).toContainEqual(["GET", "/items?limit=3"]),
    );
  });
});
