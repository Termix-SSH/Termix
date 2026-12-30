import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { get, connectHost, host } = vi.hoisted(() => ({
  get: vi.fn(),
  connectHost: vi.fn(),
  host: { id: 1, name: "web", ip: "10.0.0.1", username: "root" },
}));
const api = { get };

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
  usePluginApi: () => api,
  useTabs: () => ({ connectHost }),
  useHosts: () => ({
    hosts: [host, { id: 2, name: "db", ip: "10.0.0.2" }],
    loaded: true,
  }),
  useHost: (id?: number) => (id === 1 ? host : undefined),
  useHostStatus: () => ({ status: "online" }),
  useHostActions: () => [
    { tabType: "terminal", titleKey: "Terminal", icon, when: () => true },
    { tabType: "terminal", titleKey: "Again", icon, when: () => true },
    { titleKey: "No tab", icon, when: () => true },
    {
      tabType: "files",
      titleKey: "Files",
      icon,
      when: (h: { id: number }) => h.id === 2,
    },
    {
      tabType: "broken",
      titleKey: "Broken",
      icon,
      when: () => {
        throw new Error("no");
      },
    },
  ],
}));
vi.mock("@/plugin-host/component-registry", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  PluginComponent: (props: { id: string; onClose: () => void }) => (
    <button onClick={props.onClose}>{props.id}</button>
  ),
}));

function icon() {
  return null;
}

import { registeredWidgets } from "@/features/homepage/widgets/all";
import type { WidgetTypeDefinition } from "@/features/homepage/types";

let defs: WidgetTypeDefinition[] = [];

beforeAll(async () => {
  defs = [...registeredWidgets()];
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

function show(typeId: string, config: Record<string, unknown>) {
  const def = defs.find((entry) => entry.id === typeId)!;
  const Widget = def.component as unknown as React.ComponentType<
    Record<string, unknown>
  >;
  const all = { ...(def.defaultConfig as object), ...config };
  return render(
    <Widget
      widget={{ id: 1, typeId, title: "Title", config: all }}
      config={all}
      onConfigUpdate={() => {}}
    />,
  );
}

describe("homepage widget content", () => {
  it("search shortcuts open the site with the query in its address", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    show("search_links", {
      shortcuts: [{ label: "Wiki", queryTemplate: "https://wiki/?q={q}" }],
    });
    fireEvent.click(screen.getByText("Wiki"));
    fireEvent.click(screen.getByText("homepage.searchGo"));
    expect(open).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: " a&b c " },
    });
    fireEvent.click(screen.getByText("homepage.searchGo"));
    expect(open).toHaveBeenCalledWith(
      "https://wiki/?q=a%26b%20c",
      "_blank",
      "noopener,noreferrer",
    );
    expect(screen.queryByRole("searchbox")).toBeNull();
    fireEvent.click(screen.getByText("Wiki"));
    fireEvent.click(screen.getByText("Wiki"));
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("the search bar uses its engine or a custom address", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    show("search_bar", {
      engine: "custom",
      customUrl: "https://find/{q}",
      openInNewTab: true,
    });
    const box = screen.getByRole("searchbox");
    fireEvent.submit(box.closest("form")!);
    expect(open).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "x y" } });
    fireEvent.click(screen.getByText("homepage.searchGo"));
    expect(open).toHaveBeenCalledWith(
      "https://find/x%20y",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("a feed lists its posts without markup, or says it failed", async () => {
    get.mockResolvedValueOnce({
      data: [
        {
          title: "Post",
          link: "https://x/p",
          pubDate: "2020-05-01T00:00:00Z",
          description: "Bold text",
        },
        { title: "Bad date", link: "", pubDate: "soon", description: null },
      ],
    });
    show("rss_feed", { feedUrl: "https://x/f", showDescription: true });
    expect(
      (await screen.findByText("Post")).closest("a")?.getAttribute("href"),
    ).toBe("https://x/p");
    expect(screen.getByText("Bold text")).toBeTruthy();
    cleanup();
    get.mockResolvedValueOnce({ data: [] });
    show("rss_feed", { feedUrl: "https://x/f" });
    expect(await screen.findByText("homepage.rssNoItems")).toBeTruthy();
    cleanup();
    get.mockRejectedValueOnce(new Error("no"));
    show("rss_feed", { feedUrl: "https://x/f" });
    expect(await screen.findByText("homepage.rssLoadError")).toBeTruthy();
  });

  it("says when a feed or API is on a private address", async () => {
    get.mockRejectedValue({
      response: { data: { code: "private_address" } },
    });
    show("rss_feed", { feedUrl: "http://feed.lan/rss" });
    expect(
      await screen.findByText("homepage.privateAddressError"),
    ).toBeTruthy();
    cleanup();
    show("custom_api", { url: "http://api.lan", displayMode: "json" });
    expect(
      await screen.findByText("homepage.privateAddressError"),
    ).toBeTruthy();
    get.mockReset();
  });

  it("ping status shows the code and time, and a failed check", async () => {
    get.mockImplementation(async (_path, options) => {
      if (options.params.url === "https://down") throw new Error("no");
      return { data: { ok: true, statusCode: 200, latencyMs: 42 } };
    });
    show("ping_status", {
      urls: [
        { label: "Up", url: "https://up" },
        { label: "", url: "https://down" },
      ],
      showLatency: true,
    });
    expect(await screen.findByText("42ms")).toBeTruthy();
    expect(screen.getByText("200")).toBeTruthy();
    expect(screen.getByText("https://down")).toBeTruthy();
    expect(await screen.findByText("ERR")).toBeTruthy();
  });

  it("custom data shows as a value, a table or JSON", async () => {
    get.mockResolvedValue({
      data: { room: { temp: 21 }, rows: [{ a: 1, b: null }, "plain"] },
    });
    show("custom_api", {
      url: "https://api",
      displayMode: "value",
      displayField: "room.temp",
      label: "Room",
      unit: "C",
    });
    expect(await screen.findByText("21")).toBeTruthy();
    expect(screen.getByText("Room")).toBeTruthy();
    cleanup();
    show("custom_api", {
      url: "https://api",
      displayMode: "table",
      jsonPath: "rows",
    });
    expect(await screen.findByText("plain")).toBeTruthy();
    cleanup();
    show("custom_api", { url: "https://api", displayMode: "table" });
    expect(await screen.findByText("homepage.customApiNotArray")).toBeTruthy();
    cleanup();
    show("custom_api", { url: "https://api", displayMode: "json" });
    expect(await screen.findByText(/"temp": 21/)).toBeTruthy();
    cleanup();
    get.mockRejectedValue(new Error("no"));
    show("custom_api", { url: "https://api", displayMode: "json" });
    expect(await screen.findByText("homepage.customApiError")).toBeTruthy();
  });

  it("quick connect offers each tool a host has once and opens it", () => {
    show("quick_connect", {
      hostIds: [],
      connectionTypes: ["terminal", "files", "broken"],
      showStatus: true,
    });
    expect(screen.getAllByTitle("Terminal")).toHaveLength(2);
    expect(screen.queryByTitle("Broken")).toBeNull();
    fireEvent.click(screen.getByTitle("Files"));
    expect(connectHost).toHaveBeenCalledWith(
      expect.objectContaining({ id: 2 }),
      "files",
    );
    cleanup();
    show("quick_connect", { hostIds: [99], connectionTypes: [] });
    expect(screen.getByText("homepage.noHosts")).toBeTruthy();
  });

  it("the terminal widget waits for a click unless it connects by itself", () => {
    show("ssh_terminal", { hostId: 0 });
    expect(screen.getByText("homepage.sshTerminalNoHost")).toBeTruthy();
    cleanup();
    show("ssh_terminal", { hostId: 5 });
    expect(screen.getByText("homepage.sshTerminalNoHost")).toBeTruthy();
    cleanup();
    show("ssh_terminal", { hostId: 1 });
    expect(screen.getByText("root@10.0.0.1")).toBeTruthy();
    fireEvent.click(screen.getByText("homepage.sshTerminalConnect"));
    fireEvent.mouseDown(document.body);
    fireEvent.click(screen.getByText("terminal.view"));
    expect(screen.getByText("homepage.sshTerminalConnect")).toBeTruthy();
    cleanup();
    show("ssh_terminal", { hostId: 1, autoConnect: true });
    expect(screen.getByText("terminal.view")).toBeTruthy();
  });
});

describe("homepage widgets when something goes wrong", () => {
  it("the weather says so for an answer that is not a forecast", async () => {
    get.mockResolvedValueOnce({ data: { message: "slow down" } });
    show("weather", { location: "Paris" });
    expect(await screen.findByText("homepage.weatherLoadFailed")).toBeTruthy();
  });

  it("dashboard links say they could not be read", async () => {
    get.mockRejectedValueOnce(new Error("no"));
    show("dashboard_links", {});
    expect(await screen.findByText("dashboard.listLoadFailed")).toBeTruthy();
    expect(screen.queryByText("homepage.noDashboardLinks")).toBeNull();
  });

  it("an image gets another try when its address changes", () => {
    const def = defs.find((entry) => entry.id === "image_widget")!;
    const Widget = def.component as unknown as React.ComponentType<
      Record<string, unknown>
    >;
    const draw = (imageUrl: string) => (
      <Widget
        widget={{ id: 1, typeId: "image_widget", title: "", config: {} }}
        config={{ imageUrl, fit: "contain", alt: "pic" }}
      />
    );
    const view = render(draw("data:image/png;base64,AA=="));
    fireEvent.error(screen.getByAltText("pic"));
    expect(screen.getByText("homepage.imageFailed")).toBeTruthy();
    view.rerender(draw("data:image/png;base64,BB=="));
    expect(screen.getByAltText("pic")).toBeTruthy();
    view.rerender(draw(""));
    expect(screen.getByText("homepage.noImage")).toBeTruthy();
  });

  it("a service link without an address says what to set", () => {
    show("service_link", { url: "" });
    expect(screen.getByText("homepage.configureUrl")).toBeTruthy();
  });
});
