import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { PluginApiClient } from "@/app-api";
import { listRegisteredRailItems } from "@/sidebar/rail-items";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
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
  const deleted = new Set<string>();
  const api = {
    get: vi.fn(async (url: string) => {
      calls.push(["GET", url]);
      if (url.startsWith("/items"))
        return {
          data: {
            items: ITEMS.filter((item) => !deleted.has(`/items/${item.id}`)),
            unread: 1,
          },
        };
      if (url === "/unread") return { data: { count: 1 } };
      return { data: [] };
    }),
    post: vi.fn(async (url: string, body?: unknown) => {
      calls.push(["POST", url, body]);
      return { data: { count: 0 } };
    }),
    delete: vi.fn(async (url: string) => {
      calls.push(["DELETE", url]);
      deleted.add(url);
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
    expect(
      listRegisteredRailItems().find((item) => item.id === "alerts")?.kind,
    ).toBe("tab");
    expect(rendered.registered.panels()).toEqual(["alerts"]);
    expect(rendered.registered.tabs()).toEqual(["alerts"]);
    expect(rendered.registered.slot("shell.overlay")).toEqual([
      "alerts.mute",
      "alerts.toaster",
    ]);
    expect(rendered.registered.slot("host-page.notice")).toEqual([
      "alerts.muted",
    ]);
    expect(rendered.registered.actions().sort()).toEqual([
      "alerts.open",
      "alerts.openChannels",
      "alerts.show",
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

async function pickRowAction(row: HTMLElement, name: string) {
  fireEvent.keyDown(within(row).getByRole("button", { name: "More actions" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

describe("the bell menu", () => {
  it("lists the newest alerts and marks them all read", async () => {
    const { api, calls } = stubApi();
    rendered = await renderWithApp(plugin, { manifest, locales, api });

    const panel = rendered.renderPanel("alerts", { active: true });
    await waitFor(() =>
      expect(panel.textContent).toContain("Certificate renewal failed"),
    );
    expect(panel.textContent).toContain("Termix 2.9 is out");
    expect(calls).toContainEqual(["GET", "/items?limit=8"]);

    fireEvent.click(
      within(panel).getByRole("button", { name: locales.inbox.markAllRead }),
    );
    await waitFor(() =>
      expect(calls).toContainEqual([
        "POST",
        "/items/read",
        { all: true, read: true },
      ]),
    );
  });

  it("marks an alert read and opens the page when a row is clicked", async () => {
    const { api, calls } = stubApi();
    rendered = await renderWithApp(plugin, { manifest, locales, api });

    const panel = rendered.renderPanel("alerts", { active: true });
    fireEvent.click(
      await within(panel).findByText("Certificate renewal failed"),
    );
    await waitFor(() =>
      expect(calls).toContainEqual([
        "POST",
        "/items/read",
        { ids: [2], read: true },
      ]),
    );
    expect(rendered.shellCalls).toContainEqual({
      method: "openSingletonTab",
      args: ["alerts"],
    });
  });

  it("marks one alert read with its row button", async () => {
    const { api, calls } = stubApi();
    rendered = await renderWithApp(plugin, { manifest, locales, api });
    const panel = rendered.renderPanel("alerts", { active: true });
    const title = await within(panel).findByText("Plugins are here");
    const openButton = title.closest("button");
    expect(openButton).toBeTruthy();
    expect(openButton?.querySelector("button")).toBeNull();
    const row = title.closest("[data-slot=list-row]") as HTMLElement;
    expect(row).toHaveAccessibleName(/Unread.*Plugins are here/);
    expect(row.hasAttribute("data-unread")).toBe(true);
    fireEvent.click(
      within(row).getByRole("button", { name: locales.inbox.markRead }),
    );
    await waitFor(() =>
      expect(calls).toContainEqual([
        "POST",
        "/items/read",
        { ids: [3], read: true },
      ]),
    );
    await waitFor(() => expect(row.hasAttribute("data-unread")).toBe(false));
    expect(row).not.toHaveAccessibleName(/Unread/);
    expect(
      within(row).getByRole("button", { name: locales.inbox.markUnread }),
    ).toBeTruthy();
    expect(rendered.shellCalls).toEqual([]);
  });
});

describe("the alert history", () => {
  it("lists alerts and flags a failed delivery", async () => {
    const { api } = stubApi();
    rendered = await renderWithApp(plugin, { manifest, locales, api });
    const tab = rendered.renderTab("alerts");
    await waitFor(() =>
      expect(tab.textContent).toContain("Certificate renewal failed"),
    );
    expect(tab.textContent).toContain("1 channel failed");
    expect(tab.textContent).toContain(locales.sections.history);
    expect(
      within(tab).getByRole("table", { name: locales.nav.alerts }),
    ).toBeTruthy();
    expect(
      within(tab).queryByRole("button", { name: locales.bell.openPage }),
    ).toBeNull();
  });

  it("opens an announcement with its buttons and Markdown body", async () => {
    const { api, calls } = stubApi();
    rendered = await renderWithApp(plugin, { manifest, locales, api });
    const tab = rendered.renderTab("alerts");
    fireEvent.click(await within(tab).findByText("Plugins are here"));
    await waitFor(() =>
      expect(calls).toContainEqual([
        "POST",
        "/items/read",
        { ids: [3], read: true },
      ]),
    );
    const strong = await screen.findByText("new");
    expect(strong.tagName).toBe("STRONG");
    const post = screen.getByRole("link", { name: /Read the post/ });
    expect(post.getAttribute("href")).toBe("https://termix.site/blog");
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    expect(rendered.shellCalls).toContainEqual({
      method: "openSingletonTab",
      args: ["settings"],
    });
  });

  it("deletes an alert from its row menu", async () => {
    const { api, calls } = stubApi();
    rendered = await renderWithApp(plugin, { manifest, locales, api });
    const tab = rendered.renderTab("alerts");
    const title = await within(tab).findByText("Certificate renewal failed");
    await pickRowAction(
      title.closest("tr") as HTMLElement,
      locales.inbox.delete,
    );
    const prompt = await screen.findByRole("alertdialog");
    fireEvent.click(within(prompt).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls).toContainEqual(["DELETE", "/items/2"]));
    expect(calls.some(([method]) => method === "POST")).toBe(false);
    await waitFor(() =>
      expect(tab.textContent).not.toContain("Certificate renewal failed"),
    );
  });
});

describe("unread alerts in the history", () => {
  const rowOf = async (tab: HTMLElement, title: string) =>
    (await within(tab).findByText(title)).closest("tr") as HTMLElement;

  async function openHistory() {
    const stub = stubApi();
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: stub.api,
    });
    return { ...stub, tab: rendered.renderTab("alerts") };
  }

  it("marks unread rows and names them, and reading removes both", async () => {
    const { tab } = await openHistory();
    const unread = await rowOf(tab, "Certificate renewal failed");
    const read = await rowOf(tab, "Termix 2.9 is out");
    expect(unread.hasAttribute("data-unread")).toBe(true);
    expect(unread.className).toContain("bg-unread");
    expect(unread).toHaveAccessibleName(/Unread.*Certificate renewal failed/);
    expect(read.hasAttribute("data-unread")).toBe(false);
    expect(read).not.toHaveAccessibleName(/Unread/);

    await pickRowAction(unread, locales.inbox.markRead);
    await waitFor(() => expect(unread.hasAttribute("data-unread")).toBe(false));
    expect(unread).not.toHaveAccessibleName(/Unread/);
  });

  it("clears every mark with mark all as read", async () => {
    const { tab } = await openHistory();
    await rowOf(tab, "Certificate renewal failed");
    expect(tab.querySelectorAll("tr[data-unread]")).toHaveLength(2);
    fireEvent.click(
      within(tab).getByRole("button", { name: locales.inbox.markAllRead }),
    );
    await waitFor(() =>
      expect(tab.querySelectorAll("tr[data-unread]")).toHaveLength(0),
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
    const title = await within(view).findByText("Certificate renewal failed");
    const row = title.closest("[data-slot=list-row]") as HTMLElement;
    expect(row).toHaveAccessibleName(/Unread.*Certificate renewal failed/);
    fireEvent.click(
      within(row).getByRole("button", { name: locales.inbox.markRead }),
    );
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
