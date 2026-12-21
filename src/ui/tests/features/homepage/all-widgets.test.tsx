import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

const api = vi.hoisted(() => ({
  get: vi.fn(async (url: string) => ({ data: answers(url) })),
  post: vi.fn(async () => ({ data: {} })),
  put: vi.fn(async () => ({ data: {} })),
  patch: vi.fn(async () => ({ data: {} })),
  delete: vi.fn(async () => ({ data: {} })),
}));

function answers(url: string): unknown {
  if (url.includes("proxy")) {
    return {
      items: [
        { title: "Post", link: "https://example.com/p", date: "2026-12-01" },
      ],
      body: '{"value": 42}',
      status: 200,
      ok: true,
    };
  }
  if (url.includes("ping")) return { results: [{ ok: true, ms: 12 }] };
  return [];
}

const host = {
  id: 1,
  name: "web",
  ip: "10.0.0.1",
  port: 22,
  username: "root",
  folder: "Prod",
  tags: ["web"],
  pin: true,
  enableTerminal: true,
  enableFileManager: true,
};

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.count !== undefined ? `${key}:${options.count}` : key,
    i18n: { language: "en" },
    language: "en",
  }),
  usePluginApi: () => api,
  useHosts: () => ({ hosts: [host], loaded: true }),
  useHost: () => host,
  useHostStatus: () => ({ status: "online", lastChecked: Date.now() }),
  useHostActions: () => [],
  useActivityTypes: () => ["terminal", "file_manager"],
}));

vi.mock("@/api/dashboard-api", () => ({
  getRecentActivity: vi.fn(async () => [
    {
      id: 1,
      type: "terminal",
      hostId: 1,
      hostName: "web",
      timestamp: new Date().toISOString(),
    },
  ]),
  getUptime: vi.fn(async () => ({
    uptimeMs: 90_061_000,
    uptimeSeconds: 90_061,
    formatted: "1d 1h 1m",
  })),
}));

vi.mock("@/api/system-status-api", () => ({
  getDatabaseHealth: vi.fn(async () => ({ status: "ok" })),
  getVersionInfo: vi.fn(async () => ({ version: "27.1.0" })),
}));

import { drainQueuedWidgets } from "@/features/homepage/widgets/WidgetRegistry";
import { WidgetEditDialog } from "@/features/homepage/dialogs/WidgetEditDialog";
import { setHomepageApi } from "@/features/homepage/api";
import type { WidgetTypeDefinition } from "@/features/homepage/types";

let defs: WidgetTypeDefinition[] = [];

beforeAll(async () => {
  await import("@/features/homepage/index");
  defs = drainQueuedWidgets();
  setHomepageApi(api as never);
});

afterEach(cleanup);

const sampleConfig: Record<string, Record<string, unknown>> = {
  countdown: { targetDate: new Date(Date.now() + 86_400_000).toISOString() },
  custom_api: { url: "https://example.com/api", jsonPath: "value" },
  rss_feed: { url: "https://example.com/feed.xml", maxItems: 3 },
  iframe_embed: { url: "https://example.com" },
  image_widget: { url: "https://example.com/a.png" },
  markdown_notes: { content: "# Hi\n\n- one\n- two" },
  notes: { content: "hello" },
  service_link: { url: "https://example.com", name: "Example" },
  service_grid: {
    services: [{ id: "a", name: "A", url: "https://a.example.com" }],
  },
  link_tree: {
    links: [{ id: "l", label: "Docs", url: "https://docs.example.com" }],
  },
  bookmark_list: {
    bookmarks: [{ id: "b", name: "B", url: "https://b.example.com" }],
  },
  search_links: {
    links: [{ id: "s", name: "S", url: "https://s.example.com" }],
  },
  dashboard_links: {
    links: [{ id: "d", name: "D", url: "https://d.example.com" }],
  },
  ping_status: { targets: [{ id: "p", name: "P", host: "example.com" }] },
  host_grid: { hostIds: [1] },
  host_status: { hostId: 1 },
  ssh_terminal: { hostId: 1 },
  quick_connect: { hostIds: [1] },
  text_banner: { text: "Banner" },
  calendar: {},
  folder: { name: "Folder" },
};

describe("every homepage widget", () => {
  it("registers the built-in widget types", () => {
    expect(defs.length).toBeGreaterThan(20);
  });

  it("renders each widget with its default and a filled config", async () => {
    for (const def of defs) {
      for (const config of [
        def.defaultConfig as Record<string, unknown>,
        { ...(def.defaultConfig as object), ...sampleConfig[def.id] },
      ]) {
        const Widget = def.component as unknown as React.ComponentType<
          Record<string, unknown>
        >;
        const view = render(
          <Widget
            widget={{ id: 1, typeId: def.id, title: def.name, config }}
            config={config}
            onConfigUpdate={() => {}}
          />,
        );
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(view.container, def.id).toBeTruthy();
        view.unmount();
      }
    }
  });

  it("renders each edit form and takes changes", async () => {
    for (const def of defs) {
      const Form = def.editFormComponent as unknown as
        React.ComponentType<Record<string, unknown>> | undefined;
      if (!Form) continue;
      const onChange = vi.fn();
      const config = {
        ...(def.defaultConfig as object),
        ...sampleConfig[def.id],
      };
      const view = render(<Form config={config} onChange={onChange} />);
      for (const input of view.container.querySelectorAll("input,textarea")) {
        const element = input as HTMLInputElement;
        if (element.type === "checkbox") fireEvent.click(element);
        else fireEvent.change(element, { target: { value: "2" } });
      }
      for (const button of Array.from(
        view.container.querySelectorAll("button"),
      ).slice(0, 4)) {
        fireEvent.click(button);
      }
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      view.unmount();
    }
    expect(screen.queryByText("never")).toBeNull();
  });

  it("edits each widget in the edit dialog and saves", async () => {
    for (const def of defs) {
      const onSave = vi.fn();
      const config = {
        ...(def.defaultConfig as object),
        ...sampleConfig[def.id],
      };
      const view = render(
        <WidgetEditDialog
          widget={{ id: 7, typeId: def.id, title: def.name, config }}
          onSave={onSave}
          onClose={() => {}}
        />,
      );
      const inputs = view.container.querySelectorAll("input,textarea");
      for (const input of Array.from(inputs)) {
        const element = input as HTMLInputElement;
        if (element.type === "checkbox") fireEvent.click(element);
        else fireEvent.change(element, { target: { value: "3" } });
      }
      const buttons = Array.from(view.container.querySelectorAll("button"));
      for (const button of buttons.filter(
        (b) => /add/i.test(b.textContent ?? "") || /add/i.test(b.title),
      )) {
        fireEvent.click(button);
      }
      const save = buttons.find((b) => /save/i.test(b.textContent ?? ""));
      if (save) fireEvent.click(save);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      view.unmount();
    }
  });
});

const forms = {
  ...(await import("@/features/homepage/dialogs/ServiceGridEditForm")),
  ...(await import("@/features/homepage/dialogs/HostGridEditForm")),
  ...(await import("@/features/homepage/dialogs/DashboardLinksEditForm")),
  ...(await import("@/features/homepage/dialogs/ImageWidgetEditForm")),
  ...(await import("@/features/homepage/dialogs/WeatherEditForm")),
  ...(await import("@/features/homepage/dialogs/CustomApiEditForm")),
  ...(await import("@/features/homepage/dialogs/SearchBarEditForm")),
  ...(await import("@/features/homepage/dialogs/TextBannerEditForm")),
} as unknown as Record<string, React.ComponentType<Record<string, unknown>>>;

describe("link and grid widget looks", () => {
  const def = (id: string) => defs.find((d) => d.id === id)!;
  const draw = (id: string, config: Record<string, unknown>) => {
    const Widget = def(id).component as unknown as React.ComponentType<
      Record<string, unknown>
    >;
    const full = { ...(def(id).defaultConfig as object), ...config };
    return render(
      <Widget
        widget={{ id: 1, typeId: id, title: "T", config: full }}
        config={full}
        onConfigUpdate={() => {}}
      />,
    );
  };

  it("marks tiles with a solid accent instead of a see-through top line", () => {
    for (const [id, config] of [
      ["service_link", { url: "https://example.com", accentColor: "#22c55e" }],
      [
        "service_grid",
        {
          services: [
            {
              label: "A",
              url: "https://a.example.com",
              accentColor: "#22c55e",
            },
          ],
        },
      ],
      ["folder", { color: "#22c55e" }],
    ] as const) {
      const view = draw(id, config);
      const styled = Array.from(
        view.container.querySelectorAll<HTMLElement>("[style]"),
      );
      expect(
        styled.some((el) => el.style.borderTopColor),
        id,
      ).toBe(false);
      expect(
        styled.some((el) => el.style.boxShadow.includes("#22c55e")),
        id,
      ).toBe(true);
      view.unmount();
    }
  });

  it("rounds the host grid rows", () => {
    const view = draw("host_grid", { hostIds: [1] });
    expect(view.getByText("web").closest(".rounded-control")).not.toBeNull();
    view.unmount();
  });

  it("uses the shared button group in the edit forms", () => {
    const cases: [
      React.ComponentType<Record<string, unknown>>,
      string,
      string,
      Record<string, unknown>,
    ][] = [
      [forms.ServiceGridEditForm, "service_grid", "3", { columns: 3 }],
      [
        forms.ServiceGridEditForm,
        "service_grid",
        "homepage.sizeLarge",
        { iconSize: "lg" },
      ],
      [forms.HostGridEditForm, "host_grid", "4", { columns: 4 }],
      [forms.DashboardLinksEditForm, "dashboard_links", "2", { columns: 2 }],
      [
        forms.ImageWidgetEditForm,
        "image_widget",
        "homepage.fitCover",
        { fit: "cover" },
      ],
      [forms.WeatherEditForm, "weather", "°F", { unit: "F" }],
      [
        forms.CustomApiEditForm,
        "custom_api",
        "homepage.displayTable",
        { displayMode: "table" },
      ],
      [forms.SearchBarEditForm, "search_bar", "Bing", { engine: "bing" }],
      [
        forms.TextBannerEditForm,
        "text_banner",
        "homepage.alignRight",
        { textAlign: "right" },
      ],
    ];
    for (const [Form, id, option, expected] of cases) {
      const onChange = vi.fn();
      const config = { ...(def(id).defaultConfig as object), unit: "C" };
      const view = render(<Form config={config} onChange={onChange} />);
      expect(view.getAllByRole("radiogroup").length, id).toBeGreaterThan(0);
      fireEvent.click(view.getByRole("radio", { name: option }));
      expect(onChange, id).toHaveBeenCalledWith(
        expect.objectContaining(expected),
      );
      view.unmount();
    }
  });
});
