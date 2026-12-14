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
vi.mock("@/sidebar/host-contributions", () => ({ listHostActions: () => [] }));
vi.mock("@/shell/tab-registry", () => ({ useTabTypes: () => [] }));
vi.mock("@/shell/layout/use-layout", () => ({
  useLayout: () => ({
    tabBar: true,
    toolRow: "top",
    sidebarSide: "left",
    pageList: "list",
    pinnedPages: true,
    bottomBar: true,
    osLogos: true,
    pluginBadges: true,
    hostMenuButton: true,
    openInTree: false,
    firstTool: "",
  }),
  setLayout: vi.fn(),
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
