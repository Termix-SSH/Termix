import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/panel-layout", () => ({
  ToolbarSelect: ({
    options,
    value,
    onChange,
    label,
  }: {
    options: { value: string; label: string }[];
    value: string;
    onChange: (v: string) => void;
    label: string;
  }) => (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("@/registry/host-contributions", () => ({ listHostActions: () => [] }));
vi.mock("@/registry/tab-registry", () => ({ useTabTypes: () => [] }));
const layoutApi = vi.hoisted(() => ({ setLayout: vi.fn() }));
const prefs = vi.hoisted(() => ({
  userPrefs: { reopenTabsOnLogin: false } as Record<string, unknown>,
  savePrefs: vi.fn(),
  onPrefsChange: vi.fn(),
}));
vi.mock("@/shell/frame/pages", () => ({
  usePages: () => [
    { id: "dashboard", label: "Dashboard" },
    { id: "hosts", label: "Hosts" },
    { id: "credentials", label: "Credentials" },
  ],
}));
vi.mock("@/settings/context", () => ({
  useSettings: () => ({
    isAdmin: false,
    userPrefs: prefs.userPrefs,
    onPrefsChange: prefs.onPrefsChange,
  }),
  savePrefs: prefs.savePrefs,
}));
vi.mock("@/shell/layout/use-layout", () => ({
  useLayout: () => ({
    tabBar: "top",
    toolRow: "top",
    sidebarSide: "left",
    pageList: "list",
    pinnedPages: true,
    bottomBar: "always",
    osLogos: true,
    pluginBadges: true,
    hostMenuButton: true,
    tabRefreshButton: true,
    tabCloseButton: true,
    openInTree: false,
    firstTool: "",
    startPage: "credentials",
  }),
  setLayout: layoutApi.setLayout,
  resetLayout: vi.fn(),
}));
vi.mock("@/settings/you/InterfacePresetSettings", () => ({
  InterfacePresetSettings: () => null,
}));
vi.mock("@/settings/you/PagePins", () => ({ PagePins: () => null }));
vi.mock("@/settings/you/EveryoneDefaults", () => ({
  EveryoneDefaults: () => null,
}));

import LayoutPlace from "@/settings/you/LayoutPlace";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  prefs.userPrefs = { reopenTabsOnLogin: false };
});

const LABEL = "features.classic-layout.newUi.sidebar.userProfile.tabTitleWidth";

it("keeps the tab title width setting and saves a new choice", () => {
  localStorage.setItem("tabTitleMaxWidth", "large");
  render(<LayoutPlace />);
  for (const fold of screen.getAllByText("settings.advanced"))
    fireEvent.click(fold);
  const select = screen.getByLabelText(LABEL) as HTMLSelectElement;
  expect(select.value).toBe("large");

  fireEvent.change(select, { target: { value: "small" } });
  expect(localStorage.getItem("tabTitleMaxWidth")).toBe("small");
  expect((screen.getByLabelText(LABEL) as HTMLSelectElement).value).toBe(
    "small",
  );
});

it("opens to a chosen page or the last open tabs", () => {
  render(<LayoutPlace />);
  const select = screen.getByLabelText(
    "settings.layout.firstPage",
  ) as HTMLSelectElement;
  expect(select.value).toBe("credentials");
  expect([...select.options].map((o) => o.value)).toEqual([
    "dashboard",
    "hosts",
    "credentials",
    "last",
  ]);
  fireEvent.change(select, { target: { value: "hosts" } });
  expect(layoutApi.setLayout).toHaveBeenCalledWith({ startPage: "hosts" });
  expect(prefs.savePrefs).not.toHaveBeenCalled();
  fireEvent.change(select, { target: { value: "last" } });
  expect(prefs.savePrefs).toHaveBeenCalledWith({ reopenTabsOnLogin: true });
});

it("shows Restore open tabs when the old setting is on", () => {
  prefs.userPrefs = { reopenTabsOnLogin: true };
  render(<LayoutPlace />);
  expect(
    (screen.getByLabelText("settings.layout.firstPage") as HTMLSelectElement)
      .value,
  ).toBe("last");
});

it("no longer offers the page list and pinned pages switches", () => {
  render(<LayoutPlace />);
  expect(screen.queryByLabelText("frame.layout.pageList")).toBeNull();
  expect(screen.queryByText("frame.layout.pinnedPagesDesc")).toBeNull();
});

it("sets each window choice and shows it in the preview", () => {
  render(<LayoutPlace />);
  const preview = screen.getByRole("img", {
    name: "frame.layout.previewLabel",
  });
  expect(preview.querySelector("[data-part=tab-bar]")).toBeTruthy();
  expect(preview.querySelector("[data-part=bottom-bar]")).toBeTruthy();
  const pick = (group: string, choice: string) =>
    fireEvent.click(
      screen
        .getByRole("radiogroup", { name: `frame.layout.${group}` })
        .querySelector(`[data-value="${choice}"]`)!,
    );
  pick("sidebarSide", "right");
  expect(layoutApi.setLayout).toHaveBeenCalledWith({ sidebarSide: "right" });
  pick("tabBar", "bottom");
  expect(layoutApi.setLayout).toHaveBeenCalledWith({ tabBar: "bottom" });
  pick("toolRow", "left");
  expect(layoutApi.setLayout).toHaveBeenCalledWith({ toolRow: "left" });
  pick("bottomBar", "busy");
  expect(layoutApi.setLayout).toHaveBeenCalledWith({ bottomBar: "busy" });
  expect(screen.getByText("frame.layout.phoneNote")).toBeTruthy();
});

it("turns the buttons on tabs off", () => {
  render(<LayoutPlace />);
  for (const fold of screen.getAllByText("settings.advanced"))
    fireEvent.click(fold);
  for (const key of ["tabRefreshButton", "tabCloseButton"]) {
    const toggle = screen.getByRole("switch", { name: `frame.layout.${key}` });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(layoutApi.setLayout).toHaveBeenCalledWith({ [key]: false });
  }
});
