import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getPlugins: vi.fn(async () => [
    {
      id: "sample-plugin",
      name: "Sample",
      version: "1.0.0",
      enabled: false,
      state: "loaded",
      source: "user",
      capabilities: ["kv:own"],
      managedByServer: false,
      contributes: {},
    },
  ]),
  getPluginRegistry: vi.fn(async () => ({
    plugins: [],
    managedByServer: true,
    registry: {},
  })),
  getDeveloperMode: vi.fn(async () => ({ enabled: false, signedOnly: false })),
  previewPluginState: vi.fn(async () => ({
    enable: [],
    disable: [],
    missing: [],
  })),
  setPluginState: vi.fn(async () => ({ state: "active" })),
  setPluginOptions: vi.fn(async () => ({
    autoUpdate: false,
    pinnedVersion: null,
    channel: "stable",
  })),
}));
const confirmAnswer = vi.hoisted(() => ({ value: true }));
vi.mock("@/api/plugins-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/plugins-api")>()),
  ...api,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => vi.fn(async () => confirmAnswer.value),
}));
const i18n = vi.hoisted(() => {
  const strings: Record<string, string> = {
    "sample-plugin:plugin.name": "示例",
    "sample-plugin:plugin.description": "一个示例插件",
  };
  return {
    t: (key: string, options?: { defaultValue?: string }) =>
      strings[key] ?? options?.defaultValue ?? key,
  };
});
vi.mock("react-i18next", () => ({ useTranslation: () => i18n }));
const toasts = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toasts }));

import { usePluginsManager } from "@/plugins/use-plugins-manager";

it("waits for local consent and sends the reviewed version and capabilities", async () => {
  const { result } = renderHook(() => usePluginsManager());
  await waitFor(() => expect(result.current.loading).toBe(false));
  const plugin = result.current.plugins[0];
  await act(async () => {
    await result.current.toggle(plugin);
  });
  expect(result.current.consent).toMatchObject({
    mode: "enable",
    version: "1.0.0",
    capabilities: ["kv:own"],
  });
  expect(api.setPluginState).not.toHaveBeenCalled();
  act(() => result.current.setConsent(null));
  expect(api.setPluginState).not.toHaveBeenCalled();
  await act(async () => {
    await result.current.toggle(plugin);
  });
  await act(async () => {
    await result.current.confirmConsent();
  });
  expect(api.setPluginState).toHaveBeenCalledExactlyOnceWith(
    "sample-plugin",
    true,
    { version: "1.0.0", capabilities: ["kv:own"] },
  );
});

it("names plugins in the UI language, falling back to the manifest", async () => {
  api.getPluginRegistry.mockResolvedValueOnce({
    plugins: [
      {
        id: "browse-only",
        name: "Browse Only",
        description: "Not installed",
        author: "someone",
        category: "Tools",
        latestVersion: "1.0.0",
        versions: [],
        bundled: false,
      },
    ],
    managedByServer: true,
    registry: {},
  } as never);
  const { result } = renderHook(() => usePluginsManager());
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(
    result.current.plugins.map(({ name, description }) => ({
      name,
      description,
    })),
  ).toEqual([
    { name: "示例", description: "一个示例插件" },
    { name: "Browse Only", description: "Not installed" },
  ]);
});

it("says when turning a plugin on waits for the other admins", async () => {
  api.setPluginState.mockResolvedValueOnce({
    held: true,
    holdId: "h1",
    runsAt: "2026-11-13T01:00:00.000Z",
    minutes: 60,
  } as never);
  const { result } = renderHook(() => usePluginsManager());
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => {
    await result.current.toggle(result.current.plugins[0]);
  });
  await act(async () => {
    await result.current.confirmConsent();
  });
  expect(toasts.info).toHaveBeenCalledWith("plugins.manager.toast.held");
  expect(toasts.error).not.toHaveBeenCalled();
});

it("leaves features built into the app off the Plugins page", async () => {
  api.getPlugins.mockResolvedValueOnce([
    { id: "notes", name: "Notes", version: "1.0.0", enabled: true },
    {
      id: "totp",
      name: "TOTP",
      version: "27.1.0",
      enabled: true,
      builtIn: true,
    },
  ] as never);
  const { result } = renderHook(() => usePluginsManager());
  await waitFor(() => expect(result.current.loading).toBe(false));
  const ids = result.current.plugins.map((entry) => entry.id);
  expect(ids).toContain("notes");
  expect(ids).not.toContain("totp");
});

it("says when the installed plugins could not be loaded, until they are", async () => {
  api.getPlugins.mockRejectedValueOnce(new Error("offline"));
  const { result } = renderHook(() => usePluginsManager());
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.loadFailed).toBe(true);
  await act(() => result.current.reload());
  expect(result.current.loadFailed).toBe(false);
  expect(result.current.plugins).toHaveLength(1);
});

it("never lets an older answer replace a newer one", async () => {
  const { result } = renderHook(() => usePluginsManager());
  await waitFor(() => expect(result.current.loading).toBe(false));
  const [current] = await api.getPlugins();
  let answerOld = (_: (typeof current)[]) => {};
  api.getPlugins.mockReturnValueOnce(
    new Promise((resolve) => {
      answerOld = resolve;
    }),
  );
  let old = Promise.resolve();
  act(() => {
    old = result.current.refresh();
  });
  api.getPlugins.mockResolvedValue([{ ...current, version: "2.0.0" }]);
  await act(() => result.current.reload());
  api.getPluginRegistry.mockClear();
  await act(async () => {
    answerOld([current]);
    await old;
  });
  expect(result.current.plugins[0].version).toBe("2.0.0");
  // What the registry check found still shows.
  expect(api.getPluginRegistry).toHaveBeenCalledOnce();
  expect(result.current.refreshing).toBe(false);
  api.getPlugins.mockResolvedValue([current]);
});
