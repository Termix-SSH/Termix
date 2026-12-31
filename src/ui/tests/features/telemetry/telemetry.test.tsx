import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import "@/features";
import type { PluginApiClient, TermixApp } from "@/app-api";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/telemetry/index";
import {
  countTabTypes,
  openedSince,
  startTabTracker,
  withFeatures,
} from "@/features/telemetry/tracker";
import { manifest as manifestJson } from "../../../../backend/features/telemetry/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["telemetry"];

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key} ${Object.values(values).join(" ")}` : key,
  }),
  usePluginApi: () => api,
}));

const { StatusSetting } = await import("@/features/telemetry/StatusSetting");

const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
  api.get.mockReset();
  api.post.mockReset();
  vi.useRealTimers();
});

function fakeApp(track: boolean) {
  let layout: unknown = { version: 1, tabs: [] };
  let onChange: () => void = () => undefined;
  const posts: unknown[] = [];
  const app = {
    api: {
      get: vi.fn(async () => ({ data: { track } })),
    },
    fetch: vi.fn(async (_path: string, init?: RequestInit) => {
      posts.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 204 });
    }),
    tabs: {
      getLayout: () => layout,
      onReady: (listener: () => void) => {
        listener();
        return () => undefined;
      },
      onChange: (listener: () => void) => {
        onChange = listener;
        return () => undefined;
      },
    },
    onSettingsChanged: () => () => undefined,
  } as unknown as TermixApp;
  return {
    app,
    posts,
    setTabs(types: string[]) {
      layout = { version: 1, tabs: types.map((type) => ({ type })) };
      onChange();
    },
  };
}

describe("tab counting", () => {
  it("counts tabs per type and the ones opened since", () => {
    const before = countTabTypes({
      tabs: [{ type: "terminal" }, { type: "terminal" }, { type: "docker" }],
    });
    expect(before).toEqual({ terminal: 2, docker: 1 });
    expect(countTabTypes(null)).toEqual({});
    expect(
      openedSince(before, { terminal: 3, docker: 0, "file-manager": 1 }),
    ).toEqual({ "tab.terminal": 1, "tab.file-manager": 1 });
  });

  it("adds the built-in feature each opened tab belongs to", () => {
    const owners: Record<string, string> = {
      terminal: "ssh-terminal",
      files: "file-manager",
      other: "some-plugin",
    };
    expect(
      withFeatures(
        { "tab.terminal": 2, "tab.files": 1, "tab.other": 1, "tab.gone": 1 },
        (type) => owners[type],
      ),
    ).toEqual({
      "tab.terminal": 2,
      "tab.files": 1,
      "tab.other": 1,
      "tab.gone": 1,
      "feature.ssh-terminal": 2,
      "feature.file-manager": 1,
    });
  });
});

describe("startTabTracker", () => {
  it("sends newly opened tabs on the timer", async () => {
    vi.useFakeTimers();
    const fake = fakeApp(true);
    const stop = startTabTracker(fake.app, 1000);
    await vi.waitFor(() => expect(fake.app.api.get).toHaveBeenCalled());
    await Promise.resolve();

    fake.setTabs(["terminal"]);
    fake.setTabs(["terminal", "terminal", "docker"]);
    fake.setTabs(["docker"]);
    await vi.advanceTimersByTimeAsync(1000);

    expect(fake.posts).toEqual([
      { features: { "tab.terminal": 2, "tab.docker": 1 } },
    ]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(fake.posts).toHaveLength(1);
    stop();
  });

  it("sends nothing for a user who is not counted", async () => {
    vi.useFakeTimers();
    const fake = fakeApp(false);
    const stop = startTabTracker(fake.app, 1000);
    await vi.waitFor(() => expect(fake.app.api.get).toHaveBeenCalled());
    fake.setTabs(["terminal"]);
    await vi.advanceTimersByTimeAsync(1000);
    stop();
    expect(fake.posts).toEqual([]);
  });
});

describe("telemetry activate", () => {
  it("registers the status component and removes it on deactivate", async () => {
    api.get.mockResolvedValue({ data: { track: false } });
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: api as unknown as PluginApiClient,
    });
    expect(rendered.registered.settingsComponents()).toEqual(["status"]);
    await rendered.deactivate();
    expect(rendered.registered.settingsComponents()).toEqual([]);
    rendered = null;
  });
});

describe("StatusSetting", () => {
  const props = {
    pluginId: "telemetry",
    values: {},
    setValue: () => undefined,
    running: true,
  };

  it("shows the state and the last error", async () => {
    api.get.mockResolvedValue({
      data: {
        enabled: true,
        locked: false,
        lastSentAt: null,
        lastError: "PostHog answered 500",
      },
    });
    render(<StatusSetting {...props} />);
    await waitFor(() => expect(screen.getByText("status.on")).toBeTruthy());
    expect(screen.getByText("status.neverSent")).toBeTruthy();
    expect(
      screen.getByText("status.lastError PostHog answered 500"),
    ).toBeTruthy();
  });

  it("says when ENABLE_TELEMETRY locks it off", async () => {
    api.get.mockResolvedValue({
      data: { enabled: false, locked: true, lastSentAt: null, lastError: null },
    });
    const lockValue = vi.fn();
    render(
      <StatusSetting
        {...props}
        values={{ enabled: true }}
        lockValue={lockValue}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText("status.lockedOff")).toBeTruthy(),
    );
    expect(lockValue).toHaveBeenCalledWith("enabled", false);
  });

  it("follows the switch right away", async () => {
    api.get.mockResolvedValue({
      data: { enabled: true, locked: false, lastSentAt: null, lastError: null },
    });
    const { rerender } = render(<StatusSetting {...props} />);
    await screen.findByText("status.on");
    rerender(<StatusSetting {...props} values={{ enabled: false }} />);
    expect(screen.getByText("status.off")).toBeTruthy();
  });

  it("shows the exact next report and hides it again", async () => {
    api.get.mockImplementation(async (path: string) =>
      path === "/preview"
        ? {
            data: {
              event: "instance_heartbeat",
              properties: { host_count: 4 },
            },
          }
        : {
            data: {
              enabled: true,
              locked: false,
              lastSentAt: null,
              lastError: null,
            },
          },
    );
    render(<StatusSetting {...props} />);
    fireEvent.click(await screen.findByText("status.preview"));
    await waitFor(() =>
      expect(screen.getByText(/"host_count": 4/)).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("status.hidePreview"));
    expect(screen.queryByText(/"host_count": 4/)).toBeNull();
  });
});
