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
  features: [] as string[],
  env: [],
  contributes: {},
  versions: [],
  downloads: null,
  managedByServer: false,
  category: "",
  unsupported: false,
  needsTermix: null as string | null,
};
let linked = false;
let loadFailed = false;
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

const compact = vi.hoisted(() => ({ current: false }));
vi.mock("@/hooks/use-media-query", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useIsCompact: () => compact.current,
}));

const manager = vi.hoisted(() => ({
  reload: vi.fn(async () => {}),
  updateMany: vi.fn(),
  updateAll: vi.fn(),
  requestUpdate: vi.fn(),
  requestSwitch: vi.fn(),
}));
vi.mock("@/plugins/use-plugins-manager", () => ({
  usePluginsManager: () => ({
    plugins: loadFailed ? [] : [plugin, ...extra],
    loading: false,
    loadFailed,
    reload: manager.reload,
    refreshing: false,
    refresh: vi.fn(),
    toggle: vi.fn(),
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
    updateAll: manager.updateAll,
    requestUpdate: manager.requestUpdate,
    requestSwitch: manager.requestSwitch,
  }),
}));

async function renderTab(props: { showAdvanced?: number } = {}) {
  const i18n = i18next.createInstance();
  await i18n.use(initReactI18next).init({
    lng: "en",
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <PluginsTab advanced={<div>developer row</div>} {...props} />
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
  compact.current = false;
  linked = false;
  loadFailed = false;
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

  it("says the plugins could not be loaded instead of that there are none", async () => {
    loadFailed = true;
    await renderTab();
    expect(await screen.findByText(en.plugins.manager.loadFailed)).toBeTruthy();
    expect(screen.queryByText(en.plugins.manager.noneInstalled)).toBeNull();
    fireEvent.click(screen.getByText(en.settings.tryAgain));
    expect(manager.reload).toHaveBeenCalledOnce();
  });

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

  it("marks a plugin that could not come back and lists the rest", async () => {
    extra = [{ ...plugin, id: "git", name: "Git" }];
    const old = { used: true, group: 0, attempts: 0 };
    vi.mocked(getAfterUpdate).mockResolvedValue({
      fromVersion: "26.12",
      decidedAt: "",
      builtIn: [],
      offlineFile: null,
      plugins: [
        { ...old, id: "demo", name: "Demo Plugin", status: "back" },
        { ...old, id: "git", name: "Git", status: "failed" },
      ],
    });
    await renderTab();
    expect(await screen.findByText("Restore failed")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /^After the update/ }));
    expect(await screen.findByText("Came back")).toBeTruthy();
    expect(getRegistries).not.toHaveBeenCalled();
  });

  it("links the submit guide from Browse", async () => {
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));
    const link = screen.getByText(en.plugins.manager.communitySubmit);
    expect(link.getAttribute("href")).toBe(docsUrl("communityRegistry"));
  });

  it("filters Browse to the plugins nobody maintains", async () => {
    extra = [
      listed("active"),
      listed("frozen", { maintained: false, registryId: "official" } as never),
    ];
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));
    expect(screen.getByText("Listed active")).toBeTruthy();
    fireEvent.change(document.querySelector("select")!, {
      target: { value: "old" },
    });
    expect(screen.queryByText("Listed active")).toBeNull();
    expect(screen.getByText("Listed frozen")).toBeTruthy();
  });

  it("lists the most downloaded plugin first", async () => {
    extra = [
      listed("few", { downloads: 3 as never }),
      listed("many", { downloads: 900 as never }),
    ];
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));
    expect(
      screen
        .getByText("Listed many")
        .compareDocumentPosition(screen.getByText("Listed few")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("never asks for a newer Termix when the plugin is the old one", async () => {
    extra = [
      listed("old", { unsupported: true, latestVersion: null as never }),
    ];
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));
    const label = screen.getByText(en.plugins.manager.unsupported);
    expect(label.textContent).not.toMatch(/newer/);
    expect(screen.getByTitle(en.plugins.manager.outdatedHint)).toBeTruthy();
  });

  it("says why a plugin can't be installed in place of the button", async () => {
    extra = [
      listed("later", {
        unsupported: true,
        needsTermix: ">=26.11.0",
        latestVersion: null as never,
      }),
    ];
    await renderTab();
    fireEvent.click(screen.getByText(en.plugins.manager.tabs.browse));
    expect(screen.getByText("Listed later")).toBeTruthy();
    expect(screen.getByText("Needs Termix >=26.11.0")).toBeTruthy();
    expect(screen.getAllByText(en.plugins.manager.installedBadge)).toHaveLength(
      2,
    );
    expect(
      screen.queryByRole("button", { name: en.plugins.manager.install }),
    ).toBeNull();
  });

  it("filters Installed to the updates and updates from the row", async () => {
    extra = [
      {
        ...plugin,
        id: "stale",
        name: "Stale Plugin",
        updateAvailable: true,
        latestVersion: "1.1.0",
      },
      {
        ...plugin,
        id: "held",
        name: "Pinned Plugin",
        updateAvailable: true,
        pinnedVersion: "1.0.0" as never,
      },
    ];
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Updates (1)" }));
    expect(screen.getByText("Stale Plugin")).toBeTruthy();
    expect(screen.queryByText("Demo Plugin")).toBeNull();
    expect(screen.queryByText("Pinned Plugin")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Update to 1.1.0" }));
    expect(manager.requestUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: "stale" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: en.plugins.manager.updateAll }),
    );
    expect(manager.updateAll).toHaveBeenCalled();
  });

  it("opens a plugin from its row but not from its switch", async () => {
    await renderTab();
    fireEvent.click(screen.getByRole("switch", { name: "Demo Plugin" }));
    expect(screen.queryByText(en.plugins.manager.whatItCanDo)).toBeNull();
    fireEvent.click(screen.getByText("Demo Plugin"));
    expect(
      await screen.findByText(en.plugins.manager.whatItCanDo),
    ).toBeTruthy();
  });

  it("goes to the advanced settings when a search asks for them", async () => {
    await renderTab({ showAdvanced: 1 });
    expect(screen.getByText("developer row")).toBeTruthy();
  });

  it("lets a linked desktop switch a plugin its server does not decide", async () => {
    linked = true;
    await renderTab();
    const toggle = () => screen.getByRole("switch", { name: "Demo Plugin" });
    expect(toggle().hasAttribute("disabled")).toBe(false);

    cleanup();
    plugin.managedByServer = true;
    await renderTab();
    expect(toggle().hasAttribute("disabled")).toBe(true);
  });

  it("drops columns and picks the view from a list in a narrow window", async () => {
    compact.current = true;
    await renderTab();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByText(en.plugins.manager.table.version)).toBeNull();
    expect(screen.getByText(en.plugins.manager.table.status)).toBeTruthy();
    fireEvent.change(document.querySelector("select")!, {
      target: { value: "browse" },
    });
    expect(
      await screen.findByText(en.plugins.manager.table.description),
    ).toBeTruthy();
  });
});
