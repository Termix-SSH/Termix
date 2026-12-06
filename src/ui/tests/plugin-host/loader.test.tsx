import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lookApi = vi.hoisted(() => ({
  getLook: vi.fn(async (): Promise<unknown> => {
    throw new Error("no server");
  }),
  saveUserLook: vi.fn(),
  saveDefaultLook: vi.fn(),
}));
vi.mock("@/api/look-api", () => lookApi);
const framedStarts = vi.hoisted(() => [] as string[]);
const framedReady = vi.hoisted(() => new Map<string, Promise<void>>());
vi.mock("@/plugin-host/frames/frame-plugins", () => ({
  startFramedPlugin: vi.fn(async (entry: { id: string }) => {
    framedStarts.push(entry.id);
    return {
      handle: { app: {} },
      dispose: () => {},
      ready: framedReady.get(entry.id) ?? Promise.resolve(),
    };
  }),
}));
import { Puzzle } from "lucide-react";
import type {
  FrontendModule,
  TermixApp,
} from "@termix-ssh/plugin-sdk/frontend";
import type { PluginSummary } from "@/api/plugins-api";
import {
  configurePluginLoader,
  isPluginFrontendActive,
  orderForActivation,
  pluginsBooted,
  resetPluginLoader,
  startPluginRuntime,
  startPreLoginPlugins,
  syncPlugins,
  importWithRetry,
} from "@/plugin-host/loader";
import {
  getPluginRecord,
  getPluginStoreState,
  resetPluginStore,
} from "@/plugin-host/plugin-store";
import {
  resetRegisteredRailItems,
  visibleRailItems,
} from "@/sidebar/rail-items";
import { getTabType, resetTabTypes } from "@/shell/tab-registry";
import i18n from "@/i18n/i18n";
import { resetLook } from "@/look/look-store";
import {
  getRegisteredLayout,
  listLayouts,
  resetPluginLayouts,
  resetRegisteredLayouts,
} from "@/look/layout-registry";
import { getTheme, resetPluginThemes } from "@/look/theme-registry";

function summary(
  id: string,
  overrides: Partial<PluginSummary> = {},
): PluginSummary {
  return {
    id,
    name: id,
    version: "1.0.0",
    enabled: true,
    state: "active",
    frontend: true,
    assetVersion: "v1",
    contributes: { panels: [{ id: `${id}-panel`, titleKey: "nav.hosts" }] },
    ...overrides,
  };
}

/** A plugin that registers a rail item named after itself. */
function railPlugin(id: string, calls: string[] = []): FrontendModule {
  return {
    activate(app: TermixApp) {
      calls.push(`activate:${id}`);
      app.registerRailItem({
        id: `${id}-panel`,
        icon: Puzzle,
        titleKey: "nav.hosts",
      });
    },
    deactivate() {
      calls.push(`deactivate:${id}`);
    },
  };
}

function railIds(): string[] {
  return visibleRailItems().map((item) => item.id);
}

let plugins: PluginSummary[] = [];
let modules: Record<string, FrontendModule> = {};

beforeEach(() => {
  plugins = [];
  modules = {};
  configurePluginLoader({
    fetchPlugins: async () => plugins,
    importFrontend: async (entry) => {
      const module = modules[entry.id];
      if (!module) throw new Error(`no module for ${entry.id}`);
      return module;
    },
    loadLocale: async () => null,
    injectCss: () => null,
  });
});

afterEach(async () => {
  await resetPluginLoader();
  resetLook();
  resetRegisteredLayouts();
  resetPluginLayouts();
  resetPluginThemes();
  window.history.replaceState(null, "", "/");
  resetPluginStore();
  resetRegisteredRailItems();
  resetTabTypes();
  vi.restoreAllMocks();
});

describe("plugin loader", () => {
  it("activates an enabled plugin and deactivates it when disabled, without a reload", async () => {
    const calls: string[] = [];
    modules.alpha = railPlugin("alpha", calls);
    plugins = [summary("alpha")];

    await syncPlugins();
    expect(railIds()).toContain("alpha-panel");
    expect(isPluginFrontendActive("alpha")).toBe(true);

    plugins = [summary("alpha", { enabled: false })];
    await syncPlugins();
    expect(railIds()).not.toContain("alpha-panel");
    expect(calls).toEqual(["activate:alpha", "deactivate:alpha"]);
    expect(getPluginRecord("alpha")?.frontend).toBe("inactive");
  });

  it("re-activates the same module after disable then enable", async () => {
    const calls: string[] = [];
    modules.alpha = railPlugin("alpha", calls);

    plugins = [summary("alpha")];
    await syncPlugins();
    plugins = [summary("alpha", { enabled: false })];
    await syncPlugins();
    plugins = [summary("alpha")];
    await syncPlugins();

    expect(railIds()).toContain("alpha-panel");
    expect(calls).toEqual([
      "activate:alpha",
      "deactivate:alpha",
      "activate:alpha",
    ]);
  });

  it("disposes registrations even when deactivate throws", async () => {
    modules.alpha = {
      activate: railPlugin("alpha").activate,
      deactivate: () => {
        throw new Error("boom");
      },
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    plugins = [summary("alpha")];
    await syncPlugins();
    plugins = [];
    await syncPlugins();
    expect(railIds()).not.toContain("alpha-panel");
  });

  it("isolates a plugin whose activate throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    modules.broken = {
      activate(app) {
        app.registerRailItem({
          id: "broken-panel",
          icon: Puzzle,
          titleKey: "nav.hosts",
        });
        throw new Error("activate failed");
      },
    };
    modules.healthy = railPlugin("healthy");
    plugins = [summary("broken"), summary("healthy")];

    await syncPlugins();

    expect(getPluginRecord("broken")?.frontend).toBe("failed");
    expect(getPluginRecord("broken")?.error).toBe("activate failed");
    // What it registered before throwing is cleaned up.
    expect(railIds()).not.toContain("broken-panel");
    expect(railIds()).toContain("healthy-panel");
  });

  it("marks a plugin failed when its bundle cannot be imported", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    plugins = [summary("missing")];
    await syncPlugins();
    expect(getPluginRecord("missing")?.frontend).toBe("failed");
  });

  it("does not retry the same broken bundle, but does a new one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const activate = vi.fn(() => {
      throw new Error("nope");
    });
    modules.flaky = { activate };
    plugins = [summary("flaky")];
    await syncPlugins();
    await syncPlugins();
    expect(activate).toHaveBeenCalledTimes(1);

    modules.flaky = railPlugin("flaky");
    plugins = [summary("flaky", { assetVersion: "v2" })];
    await syncPlugins();
    expect(getPluginRecord("flaky")?.frontend).toBe("active");
  });

  it("refuses to register a view the manifest does not declare", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    modules.sneaky = {
      activate(app) {
        app.registerTab("undeclared", () => null);
      },
    };
    plugins = [summary("sneaky")];
    await syncPlugins();
    expect(getTabType("undeclared")).toBeUndefined();
    expect(getPluginRecord("sneaky")?.error).toMatch(/not declared/);
  });

  it("skips server-failed and frontend-less plugins", async () => {
    modules.down = railPlugin("down");
    modules.headless = railPlugin("headless");
    plugins = [
      summary("down", { state: "failed" }),
      summary("headless", { frontend: false }),
    ];
    await syncPlugins();
    expect(railIds()).not.toContain("down-panel");
    expect(railIds()).not.toContain("headless-panel");
  });

  it("waits for a plugin the server is still starting, then loads it", async () => {
    vi.useFakeTimers();
    try {
      const imported: string[] = [];
      modules.slow = railPlugin("slow");
      modules.after = railPlugin("after");
      configurePluginLoader({
        fetchPlugins: async () => plugins,
        importFrontend: async (entry) => {
          imported.push(entry.id);
          return modules[entry.id];
        },
        loadLocale: async () => null,
        injectCss: () => null,
      });
      plugins = [
        summary("slow", { state: "activating" }),
        summary("after", {
          state: "active",
          dependencies: { slow: "^1.0.0" },
        }),
      ];
      await syncPlugins();
      // The server answers 404 for its assets until it is running.
      expect(imported).toEqual([]);
      expect(getPluginRecord("slow")?.frontend).toBe("loading");
      expect(getPluginRecord("after")?.frontend).toBe("loading");

      plugins = [
        summary("slow"),
        summary("after", { dependencies: { slow: "^1.0.0" } }),
      ];
      await vi.advanceTimersByTimeAsync(5_000);
      await syncPlugins();
      expect(imported).toEqual(["slow", "after"]);
      expect(railIds()).toContain("slow-panel");
    } finally {
      vi.useRealTimers();
    }
  });

  it("skips plugins safe mode keeps off", async () => {
    modules.paused = railPlugin("paused");
    plugins = [summary("paused", { state: "safe-mode" })];
    await syncPlugins();
    expect(railIds()).not.toContain("paused-panel");
  });

  it("fetches public plugin lists through the bypassed plugin API prefix", async () => {
    await resetPluginLoader();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(JSON.stringify([])));

    await startPluginRuntime({ guest: true });
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(
      "/plugin-api/core/plugins/public",
    );

    await startPreLoginPlugins();
    expect(String(fetchSpy.mock.calls[1]?.[0])).toContain(
      "/plugin-api/core/plugins/public-manifest",
    );
  });

  it("keeps every plugin when the pre-login list lands after sign-in", async () => {
    modules.login = railPlugin("login");
    modules.alpha = railPlugin("alpha");
    plugins = [summary("login"), summary("alpha")];

    let releasePreLogin: (value: Response) => void = () => {};
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          releasePreLogin = resolve;
        }),
    );

    const preLogin = startPreLoginPlugins();
    await startPluginRuntime();
    releasePreLogin(new Response(JSON.stringify([summary("login")])));
    await preLogin;

    expect(isPluginFrontendActive("login")).toBe(true);
    expect(isPluginFrontendActive("alpha")).toBe(true);
  });

  it("retries failed login bundles only when explicitly requested", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response(JSON.stringify([summary("login")])),
    );
    await startPreLoginPlugins();
    expect(isPluginFrontendActive("login")).toBe(false);
    modules.login = railPlugin("login");
    await startPreLoginPlugins();
    expect(isPluginFrontendActive("login")).toBe(false);
    await startPreLoginPlugins({ retryFailed: true });
    expect(isPluginFrontendActive("login")).toBe(true);
  });

  it("starts framed plugins on the first sync after a pre-login load", async () => {
    framedStarts.length = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify([summary("login", { frontendIsolation: "frame" })]),
        ),
    );
    await startPreLoginPlugins();
    expect(framedStarts).toEqual([]);

    plugins = [
      summary("login", { frontendIsolation: "frame" }),
      summary("framed", { frontendIsolation: "frame" }),
    ];
    await startPluginRuntime();
    expect(framedStarts.sort()).toEqual(["framed", "login"]);
    expect(isPluginFrontendActive("framed")).toBe(true);
  });

  it("does not wait for a framed plugin's frame and marks a failed one", async () => {
    let fail: (error: Error) => void = () => {};
    framedReady.set(
      "slow",
      new Promise<void>((_resolve, reject) => {
        fail = reject;
      }),
    );
    plugins = [summary("slow", { frontendIsolation: "frame" })];
    await startPluginRuntime();
    expect(isPluginFrontendActive("slow")).toBe(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    fail(new Error("activate threw"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isPluginFrontendActive("slow")).toBe(false);
    expect(getPluginRecord("slow")?.frontend).toBe("failed");
    framedReady.clear();
  });

  it("pluginsBooted waits for framed plugins still starting", async () => {
    let finish: () => void = () => {};
    framedReady.set(
      "cold",
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    plugins = [summary("cold", { frontendIsolation: "frame" })];
    await startPluginRuntime();
    let booted = false;
    void pluginsBooted().then(() => {
      booted = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(booted).toBe(false);
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(booted).toBe(true);
    framedReady.clear();
  });

  it("pluginsBooted waits for a plugin the server is still starting", async () => {
    vi.useFakeTimers();
    try {
      modules.late = railPlugin("late");
      plugins = [summary("late", { state: "activating" })];
      await startPluginRuntime();
      let booted = false;
      void pluginsBooted().then(() => {
        booted = true;
      });
      await vi.advanceTimersByTimeAsync(200);
      expect(booted).toBe(false);
      plugins = [summary("late")];
      await vi.advanceTimersByTimeAsync(3_200);
      expect(booted).toBe(true);
      expect(railIds()).toContain("late-panel");
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores a pre-login load started after sign-in", async () => {
    modules.login = railPlugin("login");
    modules.alpha = railPlugin("alpha");
    plugins = [summary("login"), summary("alpha")];
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response(JSON.stringify([summary("login")])),
    );

    await startPluginRuntime();
    await startPreLoginPlugins();

    expect(isPluginFrontendActive("alpha")).toBe(true);
  });

  it("loads plugin strings on guest pages", async () => {
    modules.guest = railPlugin("guest");
    plugins = [summary("guest", { locales: ["en"] })];
    configurePluginLoader({
      fetchPlugins: async () => plugins,
      importFrontend: async (entry) => modules[entry.id],
      loadLocale: async () => ({ hello: "Hello guest" }),
      injectCss: () => null,
    });

    await startPluginRuntime({ guest: true });
    await i18n.loadNamespaces("guest");
    expect(i18n.t("hello", { ns: "guest" })).toBe("Hello guest");
  });

  it("does not fetch strings for a disabled plugin", async () => {
    const loadLocale = vi.fn(async () => null);
    modules.on = railPlugin("on");
    plugins = [
      summary("on", { locales: ["en"] }),
      summary("off", { enabled: false, locales: ["en"] }),
    ];
    configurePluginLoader({
      fetchPlugins: async () => plugins,
      importFrontend: async (entry) => modules[entry.id],
      loadLocale,
      injectCss: () => null,
    });

    await syncPlugins();
    const loaded = loadLocale.mock.calls.map(
      (call) => (call as unknown as [PluginSummary])[0].id,
    );
    expect(loaded).toContain("on");
    expect(loaded).not.toContain("off");
  });

  it("settles even when the plugin list cannot be fetched", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    configurePluginLoader({
      fetchPlugins: async () => {
        throw new Error("offline");
      },
    });
    await syncPlugins();
    expect(getPluginStoreState().settled).toBe(true);
  });
});

describe("activation order", () => {
  it("activates a dependency before its dependent", async () => {
    const calls: string[] = [];
    modules.child = railPlugin("child", calls);
    modules.parent = railPlugin("parent", calls);
    plugins = [
      summary("child", { dependencies: { parent: "^1.0.0" } }),
      summary("parent"),
    ];
    await syncPlugins();
    expect(calls).toEqual(["activate:parent", "activate:child"]);
  });

  it("blocks a plugin whose hard dependency is off", async () => {
    modules.child = railPlugin("child");
    plugins = [
      summary("child", { dependencies: { parent: "^1.0.0" } }),
      summary("parent", { enabled: false }),
    ];
    await syncPlugins();
    expect(getPluginRecord("child")?.frontend).toBe("blocked");
    expect(railIds()).not.toContain("child-panel");
  });

  it("runs without an optional dependency", () => {
    const { order, blocked } = orderForActivation([
      summary("child", { optionalDependencies: { gone: "^1.0.0" } }),
    ]);
    expect(order.map((entry) => entry.id)).toEqual(["child"]);
    expect(blocked.size).toBe(0);
  });

  it("blocks both sides of a dependency cycle", () => {
    const { order, blocked } = orderForActivation([
      summary("a", { dependencies: { b: "*" } }),
      summary("b", { dependencies: { a: "*" } }),
    ]);
    expect(order).toEqual([]);
    expect([...blocked.keys()].sort()).toEqual(["a", "b"]);
  });

  it("activates independent plugins concurrently rather than one at a time", async () => {
    modules.alpha = railPlugin("alpha");
    modules.beta = railPlugin("beta");
    plugins = [summary("alpha"), summary("beta")];

    // Each import blocks until the other has started, which only resolves
    // if both imports were kicked off before either finished.
    let releaseAlpha: () => void;
    let releaseBeta: () => void;
    const alphaStarted = new Promise<void>((resolve) => {
      releaseAlpha = resolve;
    });
    const betaStarted = new Promise<void>((resolve) => {
      releaseBeta = resolve;
    });
    configurePluginLoader({
      fetchPlugins: async () => plugins,
      importFrontend: async (entry) => {
        if (entry.id === "alpha") {
          releaseAlpha!();
          await betaStarted;
        } else if (entry.id === "beta") {
          releaseBeta!();
          await alphaStarted;
        }
        const module = modules[entry.id];
        if (!module) throw new Error(`no module for ${entry.id}`);
        return module;
      },
      loadLocale: async () => null,
      injectCss: () => null,
    });

    await syncPlugins();

    expect(railIds()).toContain("alpha-panel");
    expect(railIds()).toContain("beta-panel");
  });
});

describe("layouts and themes", () => {
  function look(layoutId: string | null) {
    return {
      layoutId,
      themeId: null,
      defaults: { layout: null, theme: null },
      defaultLook: { layout: null, theme: null },
      safeLayout: false,
      unavailable: [],
    };
  }

  function layoutPlugin(id: string, layout: string): FrontendModule {
    return {
      activate(app: TermixApp) {
        app.registerLayout({
          id: layout,
          label: layout,
          component: () => null,
        });
      },
    };
  }

  function layoutSummary(id: string, layout: string) {
    return summary(id, {
      contributes: { layouts: [{ id: layout, label: layout }] },
    });
  }

  it("loads only the chosen layout's plugin", async () => {
    lookApi.getLook.mockResolvedValueOnce(look("two"));
    modules["one-layout"] = layoutPlugin("one-layout", "one");
    modules["two-layout"] = layoutPlugin("two-layout", "two");
    modules.alpha = railPlugin("alpha");
    plugins = [
      layoutSummary("one-layout", "one"),
      layoutSummary("two-layout", "two"),
      summary("alpha"),
    ];

    await startPluginRuntime();
    expect(getPluginRecord("one-layout")?.frontend).toBe("inactive");
    expect(getPluginRecord("two-layout")?.frontend).toBe("active");
    expect(getPluginRecord("alpha")?.frontend).toBe("active");
    expect(getRegisteredLayout("two")).toBeDefined();
    expect(getRegisteredLayout("one")).toBeUndefined();
    // Both can still be chosen.
    expect(listLayouts().map((layout) => layout.id)).toEqual(
      expect.arrayContaining(["one", "two"]),
    );
  });

  it("loads no layout plugin in safe mode", async () => {
    window.history.replaceState(null, "", "/?safe-layout=1");
    lookApi.getLook.mockResolvedValueOnce(look("two"));
    modules["two-layout"] = layoutPlugin("two-layout", "two");
    plugins = [layoutSummary("two-layout", "two")];
    await startPluginRuntime();
    expect(getPluginRecord("two-layout")?.frontend).toBe("inactive");
  });

  it("refuses a layout the manifest does not declare", async () => {
    lookApi.getLook.mockResolvedValueOnce(look("two"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    modules["two-layout"] = layoutPlugin("two-layout", "undeclared");
    plugins = [layoutSummary("two-layout", "two")];
    await startPluginRuntime();
    expect(getPluginRecord("two-layout")?.frontend).toBe("failed");
    expect(getPluginRecord("two-layout")?.error).toContain(
      "contributes.layouts",
    );
  });

  it("offers a running plugin's themes with their stylesheet", async () => {
    plugins = [
      summary("paper", {
        frontend: false,
        themeVersion: "t1",
        contributes: {
          themes: [
            {
              id: "paper",
              label: "Paper",
              mode: "light",
              css: "themes/paper.css",
            },
          ],
        },
      }),
    ];
    await syncPlugins();
    const theme = getTheme("paper");
    expect(theme?.mode).toBe("light");
    expect(theme?.cssHref).toContain(
      "/plugin-assets/paper/_themes/paper.css?v=t1",
    );
  });
});

describe("importWithRetry", () => {
  const noWait = async () => {};

  it("tries a bundle that failed to load again under a new URL", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(
        new TypeError("Failed to fetch dynamically imported module: x"),
      )
      .mockResolvedValueOnce({ ok: true });
    await expect(
      importWithRetry("http://h/plugin-assets/a/frontend.js?v=1", load, noWait),
    ).resolves.toEqual({ ok: true });
    expect(load.mock.calls.map((call) => call[0])).toEqual([
      "http://h/plugin-assets/a/frontend.js?v=1",
      "http://h/plugin-assets/a/frontend.js?v=1&retry=1",
    ]);
  });

  it("does not retry a bundle that threw while running", async () => {
    const load = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(importWithRetry("u", load, noWait)).rejects.toThrow("boom");
    expect(load).toHaveBeenCalledTimes(1);
  });
});
