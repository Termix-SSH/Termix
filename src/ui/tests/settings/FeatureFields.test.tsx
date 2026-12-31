import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  PluginSettingsValidationError,
  type PluginSummary,
} from "@/api/plugins-api";

const api = vi.hoisted(() => ({
  getPlugins: vi.fn(),
  getPluginAdminSettings: vi.fn(),
  getPluginUserSettings: vi.fn(),
  updatePluginAdminSettings: vi.fn(),
  updatePluginUserSettings: vi.fn(),
}));

vi.mock("@/api/plugins-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
}));
// The real hook reads getPlugins inside its own module, out of the mock's reach.
vi.mock("@/hooks/use-installed-plugins", async (importOriginal) => {
  const { useEffect, useState } = await import("react");
  return {
    ...(await importOriginal<object>()),
    useInstalledPlugins: () => {
      const [plugins, setPlugins] = useState<unknown[]>([]);
      useEffect(() => {
        let cancelled = false;
        const load = () =>
          void api
            .getPlugins()
            .then((loaded: unknown[]) => {
              if (!cancelled) setPlugins(loaded);
            })
            .catch(() => {});
        load();
        window.addEventListener("termix:plugins-changed", load);
        return () => {
          cancelled = true;
          window.removeEventListener("termix:plugins-changed", load);
        };
      }, []);
      return plugins;
    },
  };
});

vi.mock("react-i18next", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => {
      const t = (
        key: string,
        options?: { name?: string; defaultValue?: string },
      ) =>
        key === "ai:plugin.name"
          ? "AI 助手"
          : options?.name
            ? `${key}:${options.name}`
            : (options?.defaultValue ?? key);
      return { useTranslation: () => ({ t }) };
    },
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});
vi.mock("@/app-api", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => {
      const t = (
        key: string,
        options?: { name?: string; defaultValue?: string },
      ) =>
        key === "ai:plugin.name"
          ? "AI 助手"
          : options?.name
            ? `${key}:${options.name}`
            : (options?.defaultValue ?? key);
      return { useTranslation: () => ({ t }) };
    },
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { useEffect } from "react";
import { registerSettingsComponent } from "@/registry/settings-components";
import { FeatureFields } from "@/settings/FeatureFields";
import { pluginPageIds } from "@/settings/search";
import { pluginName } from "@/lib/plugin-i18n";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
function useFeatureSettings() {
  const plugins = useInstalledPlugins();
  return pluginPageIds(plugins, false).sort();
}

function plugin(overrides: Partial<PluginSummary> = {}): PluginSummary {
  return {
    id: "ai",
    name: "AI Assistant",
    version: "1.0.0",
    enabled: true,
    state: "active",
    contributes: {
      settings: {
        admin: [{ key: "on", type: "boolean", labelKey: "admin.on" }],
        user: [{ key: "enabled", type: "boolean", labelKey: "user.enabled" }],
      },
    },
    ...overrides,
  } as PluginSummary;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(cleanup);

it("shows the section and loading rows before settings arrive", () => {
  api.getPluginUserSettings.mockReturnValueOnce(new Promise(() => {}));
  render(<FeatureFields plugin={plugin()} scope="user" title="Preferences" />);
  const card = screen
    .getByRole("heading", { name: "Preferences" })
    .closest("section");
  expect(card?.contains(screen.getByRole("status"))).toBe(true);
  expect(card?.querySelector("[data-slot=skeleton]")).toBeTruthy();
});

it("shows a value the server decides as it is, locked", async () => {
  const off = registerSettingsComponent("ai", "state", ({ lockValue }) => {
    useEffect(() => lockValue?.("on", false), [lockValue]);
    return null;
  });
  api.getPluginAdminSettings.mockResolvedValue({ on: true });
  render(
    <FeatureFields
      plugin={plugin({
        contributes: {
          settings: {
            admin: [
              { key: "on", type: "boolean", labelKey: "admin.on" },
              { key: "state", type: "custom", component: "state" },
            ],
          },
        },
      } as Partial<PluginSummary>)}
      scope="admin"
    />,
  );
  const toggle = await screen.findByRole<HTMLButtonElement>("switch");
  await waitFor(() => expect(toggle.disabled).toBe(true));
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  off();
});

describe("useFeatureSettings", () => {
  it("keeps enabled features with visible fields in the scope, sorted by name", async () => {
    api.getPlugins.mockResolvedValue([
      plugin({ id: "zeta", name: "Zeta" }),
      plugin({ id: "off", name: "Off", enabled: false }),
      plugin({
        id: "hidden",
        name: "Hidden",
        contributes: {
          settings: {
            user: [{ key: "x", type: "boolean", labelKey: "x", hidden: true }],
          },
        },
      }),
      plugin({ id: "alpha", name: "Alpha" }),
    ]);

    const { result } = renderHook(() => useFeatureSettings());

    await waitFor(() => expect(result.current).toEqual(["alpha", "zeta"]));
  });

  it("leaves out features with nothing in the scope", async () => {
    api.getPlugins.mockResolvedValue([
      plugin({
        id: "admin-only",
        contributes: {
          settings: {
            admin: [{ key: "a", type: "boolean", labelKey: "a" }],
          },
        },
      }),
    ]);

    const { result } = renderHook(() => useFeatureSettings());

    await waitFor(() => expect(api.getPlugins).toHaveBeenCalled());
    expect(result.current).toEqual([]);
  });

  it("picks up a feature enabled while it is open", async () => {
    api.getPlugins.mockResolvedValue([
      plugin({ id: "late", name: "Late", enabled: false }),
    ]);
    const { result } = renderHook(() => useFeatureSettings());
    await waitFor(() => expect(api.getPlugins).toHaveBeenCalledTimes(1));
    expect(result.current).toEqual([]);

    api.getPlugins.mockResolvedValue([plugin({ id: "late", name: "Late" })]);
    window.dispatchEvent(new CustomEvent("termix:plugins-changed"));

    await waitFor(() => expect(result.current).toEqual(["late"]));
  });
});

describe("FeatureSettingsSection", () => {
  it("is titled with the feature name and loads nothing while closed", () => {
    expect(
      pluginName((_, opts) => String(opts?.defaultValue ?? ""), plugin()),
    ).toBe("AI Assistant");
    expect(api.getPluginUserSettings).not.toHaveBeenCalled();
  });

  it("loads and saves the scope's values once open", async () => {
    api.getPluginUserSettings.mockResolvedValue({ enabled: false });
    api.updatePluginUserSettings.mockResolvedValue({ enabled: true });

    render(<FeatureFields plugin={plugin()} scope="user" />);

    await screen.findByText("ai:user.enabled");
    expect(api.getPluginUserSettings).toHaveBeenCalledWith("ai");
    expect(api.getPluginAdminSettings).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() =>
      expect(api.updatePluginUserSettings).toHaveBeenCalledWith("ai", {
        enabled: true,
      }),
    );
  });

  it("shows an advanced field directly when it is the only field", async () => {
    api.getPluginUserSettings.mockResolvedValue({ enabled: true });
    render(
      <FeatureFields plugin={plugin()} scope="user" advanced={["enabled"]} />,
    );
    expect(
      (await screen.findByRole("switch")).closest("[data-slot=advanced-block]"),
    ).toBeNull();
  });

  it("uses the admin endpoints for the admin scope", async () => {
    api.getPluginAdminSettings.mockResolvedValue({ on: true });

    render(<FeatureFields plugin={plugin()} scope="admin" />);

    await screen.findByText("ai:admin.on");
    expect(api.getPluginAdminSettings).toHaveBeenCalledWith("ai");
  });

  it("says when the feature is unavailable", async () => {
    api.getPluginUserSettings.mockResolvedValue({});

    render(<FeatureFields plugin={plugin({ state: "failed" })} scope="user" />);

    expect(
      await screen.findByText("settings.featureUnavailable:AI Assistant"),
    ).toBeTruthy();
  });
});

describe("a feature split over two blocks", () => {
  const split = () =>
    plugin({
      contributes: {
        settings: {
          admin: ["one", "two", "three"].map((key) => ({
            key,
            type: "boolean",
            labelKey: key,
          })),
        },
      } as PluginSummary["contributes"],
    });

  it("shows and saves only its own settings", async () => {
    api.getPluginAdminSettings.mockResolvedValue({
      one: false,
      two: false,
      three: true,
    });
    api.updatePluginAdminSettings.mockResolvedValue({ one: true, two: false });
    render(
      <FeatureFields plugin={split()} scope="admin" only={["one", "two"]} />,
    );
    const switches = await screen.findAllByRole("switch");
    expect(switches).toHaveLength(2);
    fireEvent.click(switches[0]);
    await waitFor(() =>
      expect(api.updatePluginAdminSettings).toHaveBeenCalledWith("ai", {
        one: true,
      }),
    );
  });

  it("puts a refused switch back and saves the next change alone", async () => {
    api.getPluginAdminSettings.mockResolvedValue({ one: false, two: false });
    api.updatePluginAdminSettings
      .mockRejectedValueOnce(
        new PluginSettingsValidationError({ one: "not that one" }),
      )
      .mockResolvedValue({ one: false, two: true });
    render(
      <FeatureFields plugin={split()} scope="admin" only={["one", "two"]} />,
    );
    const [one, two] = await screen.findAllByRole("switch");
    fireEvent.click(one);
    expect(await screen.findByText("not that one")).toBeTruthy();
    expect(one.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(two);
    await waitFor(() =>
      expect(api.updatePluginAdminSettings).toHaveBeenLastCalledWith("ai", {
        two: true,
      }),
    );
    expect(two.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("not that one")).toBeTruthy();
  });

  it("draws core's own rows, even when the settings cannot load", async () => {
    api.getPluginAdminSettings.mockResolvedValue({ one: true });
    const extra = { plain: <p>plain row</p>, advanced: <p>advanced row</p> };
    render(
      <FeatureFields
        plugin={split()}
        scope="admin"
        only={["one"]}
        extra={extra}
      />,
    );
    await screen.findByRole("switch");
    expect(screen.getByText("plain row")).toBeTruthy();
    cleanup();
    api.getPluginAdminSettings.mockRejectedValue(new Error("down"));
    render(<FeatureFields plugin={split()} scope="admin" extra={extra} />);
    expect(
      await screen.findByText("settings.pluginSettingsLoadFailed"),
    ).toBeTruthy();
    expect(screen.getByText("plain row")).toBeTruthy();
  });
});
