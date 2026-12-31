import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
  useHosts: () => ({
    hosts: [
      { id: 1, name: "web", ip: "10.0.0.1" },
      { id: 2, name: "", ip: "10.0.0.2" },
    ],
    loaded: true,
  }),
  useHostActions: () => [
    { tabType: "terminal", titleKey: "Terminal", icon: () => null },
    { tabType: "files", titleKey: "Files", icon: () => null },
  ],
  useActivityTypes: () => ["terminal", "file_manager"],
}));

import { WidgetEditDialog } from "@/features/homepage/dialogs/WidgetEditDialog";

afterEach(cleanup);

/** Opens a widget's form, runs the edits and answers what Save stored. */
function edit(
  typeId: string,
  config: Record<string, unknown>,
  change: () => void,
) {
  const onSave = vi.fn();
  render(
    <WidgetEditDialog
      widget={{ id: 7, typeId, title: "T", config }}
      onSave={onSave}
      onClose={() => {}}
    />,
  );
  change();
  fireEvent.click(screen.getByText("homepage.save"));
  expect(onSave).toHaveBeenCalledTimes(1);
  return onSave.mock.calls[0][2] as Record<string, unknown>;
}

const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const last = <T,>(list: T[]) => list[list.length - 1];

describe("widget edit forms with a list", () => {
  it.each([
    ["bookmark_list", "links", "homepage.addLink", "homepage.linkLabel"],
    ["ping_status", "urls", "homepage.addPingUrl", "homepage.pingLabel"],
    ["service_grid", "services", "homepage.addService", "homepage.linkLabel"],
  ])("%s adds, edits and removes entries", (typeId, key, add, label) => {
    const saved = edit(
      typeId,
      { [key]: [{ label: "old", url: "https://old" }], refreshInterval: 30 },
      () => {
        press(add);
        type(last(screen.getAllByPlaceholderText(label)), "new");
        type(
          last(screen.getAllByPlaceholderText("https://...")),
          "https://new",
        );
        fireEvent.click(
          screen.getAllByRole("button", { name: "common.remove" })[0],
        );
      },
    );
    expect(saved[key]).toEqual([{ label: "new", url: "https://new" }]);
  });

  it("search_links keeps the icon only when there is one", () => {
    const saved = edit(
      "search_links",
      { shortcuts: [{ label: "a", queryTemplate: "https://a", icon: "x" }] },
      () => {
        type(screen.getAllByPlaceholderText("🔍")[0], "");
        press("homepage.addSearchShortcut");
        type(
          last(
            screen.getAllByPlaceholderText("https://example.com/search?q={q}"),
          ),
          "https://b/{q}",
        );
        type(last(screen.getAllByPlaceholderText("homepage.linkLabel")), "b");
        type(last(screen.getAllByPlaceholderText("🔍")), "B");
      },
    );
    expect(saved.shortcuts).toEqual([
      { label: "a", queryTemplate: "https://a", icon: undefined },
      { label: "b", queryTemplate: "https://b/{q}", icon: "B" },
    ]);
  });

  it("link_tree edits sections and the links in them", () => {
    const saved = edit("link_tree", { sections: [], compact: false }, () => {
      press("homepage.addSection");
      press("homepage.addSection");
      const headings = () =>
        screen.getAllByPlaceholderText("homepage.sectionHeading");
      type(headings()[1], "Docs");
      fireEvent.click(
        screen.getAllByRole("button", { name: "homepage.addLink" })[1],
      );
      fireEvent.click(
        screen.getAllByRole("button", { name: "homepage.addLink" })[1],
      );
      type(screen.getAllByPlaceholderText("homepage.linkLabel")[1], "Termix");
      type(
        screen.getAllByPlaceholderText("https://...")[1],
        "https://termix.site",
      );
      // The first section, then the empty link of the one that is left.
      fireEvent.click(
        screen.getAllByRole("button", { name: "common.remove" })[0],
      );
      fireEvent.click(
        screen.getAllByRole("button", { name: "common.remove" })[1],
      );
      fireEvent.click(screen.getByRole("checkbox"));
    });
    expect(saved).toEqual({
      sections: [
        {
          heading: "Docs",
          links: [{ label: "Termix", url: "https://termix.site" }],
        },
      ],
      compact: true,
    });
  });
});

describe("widget edit forms with choices", () => {
  it("quick_connect picks hosts, tools and a layout", () => {
    const saved = edit(
      "quick_connect",
      {
        hostIds: [1],
        connectionTypes: ["terminal"],
        layout: "list",
        showStatus: false,
      },
      () => {
        fireEvent.click(screen.getByLabelText("web"));
        fireEvent.click(screen.getByLabelText("10.0.0.2"));
        fireEvent.click(screen.getByLabelText("Terminal"));
        fireEvent.click(screen.getByLabelText("Files"));
        fireEvent.click(screen.getByLabelText("homepage.gridLayout"));
        fireEvent.click(screen.getByLabelText("homepage.showStatus"));
      },
    );
    expect(saved).toEqual({
      hostIds: [2],
      connectionTypes: ["files"],
      layout: "grid",
      showStatus: true,
    });
  });

  it("recent_activity filters by type and keeps at least one line", () => {
    const saved = edit(
      "recent_activity",
      { maxItems: 5, filterTypes: ["terminal"], showTimestamp: true },
      () => {
        press("terminal");
        press("file manager");
        type(screen.getByRole("spinbutton"), "0");
        fireEvent.click(screen.getByLabelText("homepage.showTimestamp"));
      },
    );
    expect(saved).toEqual({
      maxItems: 1,
      filterTypes: ["file_manager"],
      showTimestamp: false,
    });
  });

  it("service_link hides the image address when images are off", () => {
    const saved = edit("service_link", { url: "https://a" }, () => {
      type(screen.getByPlaceholderText("https://example.com"), "https://b");
      type(
        screen.getByPlaceholderText("homepage.serviceNamePlaceholder"),
        "About",
      );
      type(
        screen.getByPlaceholderText("https://example.com/logo.png"),
        "https://b/l.png",
      );
      fireEvent.click(screen.getByRole("switch"));
      expect(
        screen.queryByPlaceholderText("https://example.com/logo.png"),
      ).toBeNull();
    });
    expect(saved).toEqual({
      url: "https://b",
      description: "About",
      imageUrl: "https://b/l.png",
      showImage: false,
    });
  });

  it("service_grid sets columns, size and labels", () => {
    const saved = edit(
      "service_grid",
      { services: [], columns: 2, iconSize: "sm", showLabels: false },
      () => {
        fireEvent.click(screen.getByText("4"));
        fireEvent.click(screen.getByText("homepage.sizeLarge"));
        fireEvent.click(screen.getByLabelText("homepage.showLabels"));
      },
    );
    expect(saved).toMatchObject({
      columns: 4,
      iconSize: "lg",
      showLabels: true,
    });
  });

  it("custom_api asks for the fields its display needs", () => {
    const saved = edit(
      "custom_api",
      { url: "", displayMode: "value", refreshInterval: 60 },
      () => {
        type(
          screen.getByPlaceholderText("https://api.example.com/data"),
          "https://api",
        );
        type(screen.getByPlaceholderText("data.temperature"), "temp");
        type(screen.getByPlaceholderText("°C"), "F");
        type(
          screen.getByPlaceholderText("homepage.customApiLabelPlaceholder"),
          "Room",
        );
        type(screen.getByRole("spinbutton"), "3");
      },
    );
    expect(saved).toEqual({
      url: "https://api",
      displayMode: "value",
      displayField: "temp",
      unit: "F",
      label: "Room",
      refreshInterval: 10,
    });
    cleanup();
    expect(
      edit("custom_api", { displayMode: "table", refreshInterval: 60 }, () =>
        type(screen.getByPlaceholderText("data.items"), "rows"),
      ).jsonPath,
    ).toBe("rows");
  });

  it("markdown_notes sets and clears its color", () => {
    const saved = edit(
      "markdown_notes",
      { content: "a", renderMarkdown: false, backgroundColor: "#112233" },
      () => {
        press("homepage.clearColor");
        expect(screen.queryByText("homepage.clearColor")).toBeNull();
        type(screen.getByDisplayValue("a"), "# b");
        fireEvent.click(screen.getByLabelText("homepage.renderMarkdown"));
      },
    );
    expect(saved).toEqual({
      content: "# b",
      renderMarkdown: true,
      backgroundColor: undefined,
    });
  });

  it("countdown and rss_feed keep what was typed inside their limits", () => {
    expect(
      edit(
        "countdown",
        { label: "", targetDate: "", showDays: true, showHours: true },
        () => {
          type(
            screen.getByPlaceholderText("homepage.countdownLabelPlaceholder"),
            "Launch",
          );
          fireEvent.click(screen.getByLabelText("homepage.countdownShowDays"));
          fireEvent.click(screen.getByLabelText("homepage.countdownShowHours"));
        },
      ),
    ).toEqual({
      label: "Launch",
      targetDate: "",
      showDays: false,
      showHours: false,
    });
    cleanup();
    expect(
      edit(
        "rss_feed",
        { feedUrl: "", maxItems: 5, showDescription: false },
        () => {
          type(
            screen.getByPlaceholderText("https://example.com/feed.xml"),
            "https://f",
          );
          type(screen.getByRole("spinbutton"), "500");
          fireEvent.click(screen.getByRole("switch"));
        },
      ),
    ).toEqual({ feedUrl: "https://f", maxItems: 50, showDescription: true });
  });
});
