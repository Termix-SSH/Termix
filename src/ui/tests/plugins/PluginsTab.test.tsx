import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import i18next from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import en from "@/locales/en.json";
import { PluginsTab } from "@/plugins/PluginsTab";
import { waitFor } from "@testing-library/react";
import { setPermissionsForTesting } from "@/hooks/use-permissions";
import { getRegistries, setRegistryEnabled } from "@/api/plugins-api";
import { getAfterUpdate } from "@/api/plugins-after-update-api";
import { docsUrl } from "@/lib/docs";

const plugin = {
  id: "demo",
  name: "Demo Plugin",
  description: "Does demo things",
  version: "1.0.0",
  latestVersion: "1.0.0",
  installed: true,
  inRegistry: true,
  enabled: true,
  status: "running",
  updateAvailable: false,
  pinnedVersion: null,
  addedCapabilities: [],
  capabilities: [],
  contributes: {},
  versions: [],
  downloads: null,
  managedByServer: false,
  kinds: [] as string[],
  category: "",
  unsupported: false,
  needsTermix: null as string | null,
};
let linked = false;
let extra: Array<typeof plugin> = [];
let registries: Array<{ id: string }> = [];

function listed(
  id: string,
  overrides: Partial<typeof plugin> = {},
): typeof plugin {
  return {
    ...plugin,
    id,
    name: `Listed ${id}`,
    installed: false,
    status: null as never,
    ...overrides,
  };
}

vi.mock("@/api/plugins-after-update-api", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getAfterUpdate: vi.fn(),
}));
const updateCheck = vi.hoisted(() => ({
  current: { version: null as string | null, blocked: [] as unknown[] },
}));
vi.mock("@/api/plugins-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getRegistries: vi.fn(),
  setRegistryEnabled: vi.fn(),
  getPluginProcesses: () => Promise.reject(new Error("no access")),
  getPluginUpdateCheck: () => Promise.resolve(updateCheck.current),
}));

const manager = vi.hoisted(() => ({
  updateMany: vi.fn(),
  requestSwitch: vi.fn(),
}));
vi.mock("@/plugins/use-plugins-manager", () => ({
  usePluginsManager: () => ({
    plugins: [plugin, ...extra],
    loading: false,
    refreshing: false,
    refresh: vi.fn(),
    registryError: null,
    managedByServer: linked,
    busy: new Set(),
    consent: null,
    setConsent: vi.fn(),
    confirmConsent: vi.fn(),
    developerMode: false,
    signedOnly: false,
    registries,
    updateMany: manager.updateMany,
    requestSwitch: manager.requestSwitch,
  }),
}));

async function renderTab() {
  const i18n = i18next.createInstance();
  await i18n.use(initReactI18next).init({
    lng: "en",
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <PluginsTab />
    </I18nextProvider>,
  );
}

beforeEach(() => {
  updateCheck.current = { version: null, blocked: [] };
  vi.mocked(getRegistries).mockReset();
  vi.mocked(setRegistryEnabled).mockReset();
  vi.mocked(getAfterUpdate).mockReset().mockResolvedValue(null);
  setPermissionsForTesting([], false);
  localStorage.clear();
  linked = false;
  extra = [];
  registries = [];
  plugin.managedByServer = false;
});
afterEach(cleanup);

describe("PluginsTab", () => {
  it.each([true, false])(
    "remembers the first Community answer (%s)",
    async (answer) => {
      setPermissionsForTesting([], true);
      const state = {
        managedByServer: false,
        official: { id: "official", url: "" },
        community: {
          id: "community",
          url: "",
          enabled: false,
          answered: false,
        },
        custom: [],
      };
      vi.mocked(getRegistries).mockResolvedValue(state);
      vi.mocked(setRegistryEnabled).mockImplementation(async (_, enabled) => {
        state.community = { ...state.community, enabled, answered: true };
      });
      await renderTab();
      fireEvent.click(
        await screen.findByRole("button", {
          name: answer ? "Turn on" : "Keep off",
        }),
      );
      await waitFor(() =>
        expect(setRegistryEnabled).toHaveBeenCalledWith("community", answer),
      );
      cleanup();
      await renderTab();
      await waitFor(() => expect(getRegistries).toHaveBeenCalledTimes(2));
      expect(
        screen.queryByText(en.plugins.manager.registries.communityConfirmTitle),
      ).toBeNull();
    },
  );

  it("does not save an answer when the page closes with the question open", async () => {
    setPermissionsForTesting([], true);
    vi.mocked(getRegistries).mockResolvedValue({
      managedByServer: false,
      official: { id: "official", url: "" },
      community: { id: "community", url: "", enabled: false },
      custom: [],
    });
    await renderTab();
    await screen.findByRole("button", { name: "Keep off" });
    cleanup();
    await new Promise((r) => setTimeout(r, 20));
    expect(setRegistryEnabled).not.toHaveBeenCalled();
  });

  it("shows recovery in Installed and skips the Community question for a normal user", async () => {
    vi.mocked(getAfterUpdate).mockResolvedValue({
      fromVersion: "26.12",
      decidedAt: "",
      builtIn: [],
      offlineFile: null,
      plugins: [
        {
          id: "demo",
          name: "Demo Plugin",
          status: "back",
          used: true,
          group: 0,
          attempts: 0,
        },
      ],
    });
    await renderTab();
    expect(
      await screen.findByText("Restored on upgrade", {
        selector: '[data-slot="badge"]',
      }),
    ).toBeTruthy();
    expect(
      screen.getByText("After the update | 1 came back, 0 failed"),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "After the update" }),
    ).toBeNull();
    expect(getRegistries).not.toHaveBeenCalled();
  });

  it("names the sort dropdown with its current order", async () => {
    await renderTab();
    expect(
      screen.getAllByRole("combobox", { name: "Sort by Name" }).length,
    ).toBeGreaterThan(0);
  });

  it("offers the update on a blocked plugin", async () => {
    extra = [
      {
        ...plugin,
        id: "old",
        name: "Old Plugin",
        enabled: false,
        status: "blocked",
        updateAvailable: true,
        latestVersion: "2.0.0",
        addedCapabilities: ["operations:provide"] as never[],
      },
    ];
    await renderTab();
    expect(
      screen.getAllByRole("button", { name: /Review update/ }).length,
    ).toBeGreaterThan(0);
  });

  it("names API 1 plugins, says why and links the guide", async () => {
    extra = [
      {
        ...plugin,
        id: "old",
        name: "Old Plugin",
        enabled: false,
        isolation: "legacy",
      } as typeof plugin,
    ];
    await renderTab();
    expect(
      screen.getByText(/stays off until it is updated: Old Plugin/),
    ).toBeTruthy();
    expect(screen.getByText(/made for plugin API 1/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "How plugins move to API 2" }),
    ).toHaveProperty("href", docsUrl("pluginApi2"));
  });

  it("updates the API 1 plugins that have an update from the notice", async () => {
    extra = [
      {
        ...plugin,
        id: "old",
        name: "Old Plugin",
        enabled: false,
        isolation: "legacy",
        updateAvailable: true,
        latestVersion: "2.0.0",
      } as typeof plugin,
      {
        ...plugin,
        id: "stuck",
        name: "Stuck Plugin",
        enabled: false,
        isolation: "legacy",
      } as typeof plugin,
    ];
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Update it now" }));
    expect(manager.updateMany).toHaveBeenCalledWith(["old"]);
  });

  it("lists plugins the next Termix release would turn off", async () => {
    updateCheck.current = {
      version: "26.12.0",
      blocked: [
        {
          id: "demo",
          name: "Demo Plugin",
          version: "1.0.0",
          enabled: true,
          reason: "termix",
          needs: "<26.12.0",
        },
      ],
    };
    await renderTab();
    expect(
      await screen.findByText(
        "Termix 26.12.0 is out. 1 plugin will stay off on it until you update it: Demo Plugin (needs Termix <26.12.0).",
      ),
    ).toBeTruthy();
  });

  it("points to the Registries tab and links the submit guide", async () => {
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));

    expect(
      screen.getByText(en.plugins.manager.registries.browseHint, {
        exact: false,
      }),
    ).toBeTruthy();
    const link = screen.getByText(en.plugins.manager.communitySubmit);
    expect(link.getAttribute("href")).toBe(docsUrl("communityRegistry"));
  });

  it("puts plugins nobody maintains in their own group with one sentence", async () => {
    extra = [
      listed("kept", { name: "Kept Plugin" }),
      listed("old", { name: "Old Plugin", maintained: false } as never),
    ];
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));

    expect(
      screen.getAllByText(en.plugins.manager.groups.unmaintained)[0],
    ).toBeTruthy();
    expect(
      screen.getByText(en.plugins.manager.unmaintained.explain),
    ).toBeTruthy();
    const kept = screen.getByText("Kept Plugin");
    const old = screen.getByText("Old Plugin");
    expect(
      kept.compareDocumentPosition(old) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("filters to frozen plugins from the hidden official registry", async () => {
    extra = [
      listed("active"),
      listed("frozen", { maintained: false, registryId: "official" } as never),
    ];
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));
    fireEvent.click(
      screen.getByRole("switch", {
        name: en.plugins.manager.groups.unmaintained,
      }),
    );
    expect(screen.queryByText("Listed active")).toBeNull();
    expect(screen.getByText("Listed frozen")).toBeTruthy();
  });

  it("shows the new maintainer with one Switch button", async () => {
    extra = [
      listed("old", {
        name: "Old Plugin",
        maintained: false,
        adoption: {
          registryId: "community",
          repository: "https://github.com/someone/Plugin-Old",
          developer: "someone",
          version: "2.0.0",
          capabilities: [],
          active: false,
        },
      } as never),
    ];
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));

    expect(screen.getByText("New maintainer: someone")).toBeTruthy();
    const buttons = screen.getAllByRole("button", {
      name: en.plugins.manager.unmaintained.switch,
    });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(manager.requestSwitch).toHaveBeenCalledWith(
      expect.objectContaining({ id: "old" }),
    );
  });

  it("offers to turn on community plugins right in Browse", async () => {
    registries = [{ id: "official" }];
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));
    expect(screen.getByText(en.plugins.manager.communityOff)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: en.plugins.manager.communityTurnOn }),
    ).toBeTruthy();

    cleanup();
    registries = [{ id: "official" }, { id: "community" }];
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));
    expect(screen.queryByText(en.plugins.manager.communityOff)).toBeNull();
  });

  it("hides installed plugins in Browse until shown", async () => {
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));

    expect(screen.queryByText("Demo Plugin")).toBeNull();
    expect(screen.getByText(en.plugins.manager.allInstalled)).toBeTruthy();

    fireEvent.click(screen.getByRole("switch"));

    expect(screen.getByText("Demo Plugin")).toBeTruthy();
    expect(localStorage.getItem("pluginsTab.browseInstalled")).toBe("show");
  });

  it("filters Browse by what a plugin adds", async () => {
    extra = [
      listed("layout", { kinds: ["layouts", "tabs"] }),
      listed("tabs", { kinds: ["tabs"] }),
    ];
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));
    expect(screen.getByText("Listed layout")).toBeTruthy();
    expect(screen.getByText("Listed tabs")).toBeTruthy();

    const [layoutsFilter] = screen.getAllByRole("button", {
      name: new RegExp(`^${en.plugins.manager.kinds.layouts}`),
    });
    fireEvent.click(layoutsFilter);

    expect(screen.getByText("Listed layout")).toBeTruthy();
    expect(screen.queryByText("Listed tabs")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", {
        name: `Remove filter ${en.plugins.manager.kinds.layouts}`,
      }),
    );
    expect(screen.getByText("Listed tabs")).toBeTruthy();
  });

  it("hides plugins this build can't run until shown", async () => {
    extra = [
      listed("later", {
        unsupported: true,
        needsTermix: ">=26.11.0",
        latestVersion: null as never,
      }),
    ];
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));
    expect(screen.queryByText("Listed later")).toBeNull();

    fireEvent.click(
      screen.getByRole("switch", { name: /Show unsupported \(1\)/ }),
    );

    expect(screen.getByText("Listed later")).toBeTruthy();
    expect(screen.getByText("Needs Termix >=26.11.0")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: en.plugins.manager.install }),
    ).toBeNull();
  });

  it("pages a long Browse list", async () => {
    extra = Array.from({ length: 30 }, (_, i) =>
      listed(`p${String(i).padStart(2, "0")}`),
    );
    localStorage.setItem("pluginsTab.view", "list");
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));

    expect(screen.getAllByText(/^Listed p/)).toHaveLength(24);
    expect(screen.getByText("1-24 of 30")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: en.plugins.manager.pager.next }),
    );
    expect(screen.getAllByText(/^Listed p/)).toHaveLength(6);
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
  });

  it("switches to a table and remembers it", async () => {
    localStorage.setItem("pluginsTab.view", "grid");
    await renderTab();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByLabelText(en.panel.columns.title)).toBeTruthy();

    fireEvent.click(screen.getByLabelText(en.panel.listView));

    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByText(en.plugins.manager.table.version)).toBeTruthy();
    expect(screen.queryByLabelText(en.panel.columns.title)).toBeNull();
    expect(localStorage.getItem("pluginsTab.view")).toBe("list");

    cleanup();
    await renderTab();
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("uses the saved column count for the grid", async () => {
    localStorage.setItem("pluginsTab.view", "grid");
    localStorage.setItem("pluginsTab.columns", "5");
    const { container } = await renderTab();
    const grid = container.querySelector<HTMLElement>(
      "[style*='grid-template-columns']",
    );
    // jsdom 31 folds the calc, so "/ 5" reads as "20%"
    expect(grid?.style.gridTemplateColumns).toMatch(/\/ 5|20%/);
  });

  it("fits auto columns to the tab width, not the window", async () => {
    localStorage.setItem("pluginsTab.view", "grid");
    const { container } = await renderTab();
    const grid = container.querySelector<HTMLElement>(
      "[style*='grid-template-columns']",
    );
    expect(grid?.style.gridTemplateColumns).toContain("auto-fill");
  });

  it("lets a linked desktop switch a plugin its server does not decide", async () => {
    linked = true;
    await renderTab();
    const toggle = () =>
      screen.getByRole("button", { name: en.plugins.manager.disable });
    expect(toggle().hasAttribute("disabled")).toBe(false);

    cleanup();
    plugin.managedByServer = true;
    await renderTab();
    expect(toggle().hasAttribute("disabled")).toBe(true);
  });
});
