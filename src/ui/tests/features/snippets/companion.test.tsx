import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { CompanionProps, TermixApp } from "@/app-api";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import * as plugin from "@/features/snippets/index";
import { SnippetsCompanion } from "@/features/snippets/SnippetsCompanion";
import { manifest as manifestJson } from "../../../../backend/features/snippets/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["snippets"];

const send = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => true));

const sessions = vi.hoisted(() => [] as Record<string, unknown>[]);

vi.mock("@/app-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app-api")>();
  return {
    ...actual,
    invokeAction: (id: string, ...args: unknown[]) =>
      id === "terminal.sendToSession"
        ? send(...args)
        : id === "terminal.listSessions" && sessions.length
          ? Promise.resolve(sessions)
          : actual.invokeAction(id, ...args),
  };
});

const manifest = manifestJson as unknown as PluginManifest;

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
  companionTabType = "terminal";
});

const deploy = {
  id: 3,
  name: "Deploy",
  content: "deploy $HOST",
  description: null,
  folder: null,
  order: 0,
  hostFilter: null,
  isNote: false,
};

const host = {
  id: "7",
  name: "web",
  ip: "10.0.0.7",
  port: 22,
  username: "root",
  enableSsh: true,
};

// Renders the panel inside the plugin's scope through a test slot.
let companionTabType = "terminal";
const withCompanion = {
  activate(app: TermixApp) {
    plugin.activate(app);
    app.registerSlotContribution("test.companion", {
      actionId: "test.companion",
      titleKey: "nav.snippets",
      kind: "component",
      component: (() => (
        <SnippetsCompanion
          {...({
            tab: {
              id: "tab-1",
              type: companionTabType,
              label: "web",
              host: companionTabType === "terminal" ? host : undefined,
            },
            host: companionTabType === "terminal" ? host : undefined,
            getHandle: () => null,
            side: "right",
            isVisible: true,
            close: () => {},
            setSide: () => {},
          } as unknown as CompanionProps)}
        />
      )) as never,
    });
  },
};

describe("snippets panel beside a terminal", () => {
  it("registers the panel toggle and dashboard card", async () => {
    rendered = await renderWithApp(plugin, { manifest, locales });
    expect(rendered.registered.actions()).toContain("snippets.togglePanel");
    expect(rendered.registered.slot("tab.menu")).toContain(
      "snippets.togglePanel",
    );
    expect(rendered.registered.dashboardCards()).toEqual(["snippets"]);
  });

  it("only offers the panel when the host did not turn it off", () => {
    expect(plugin.snippetsPanelEnabled(host)).toBe(true);
    expect(
      plugin.snippetsPanelEnabled({
        pluginSettings: { snippets: { showPanel: false } },
      }),
    ).toBe(false);
  });

  it("runs a snippet in its own terminal", async () => {
    const api = { get: vi.fn(async () => ({ data: [deploy] })) };
    rendered = await renderWithApp(withCompanion, {
      manifest,
      locales,
      api: api as never,
      permissions: ["snippets.view"],
    });
    rendered.renderSlot("test.companion");
    fireEvent.click(await screen.findByText("Deploy"));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith("tab-1", "deploy 10.0.0.7", {
        run: true,
        reveal: true,
      }),
    );
  });
});

describe("running in every open terminal", () => {
  it("sends the snippet to all sessions, each with its own host", async () => {
    sessions.push(
      { id: "tab-1", label: "web", hostName: "web", ip: "10.0.0.7" },
      { id: "tab-2", label: "db", hostName: "db", ip: "10.0.0.8" },
    );
    const api = { get: vi.fn(async () => ({ data: [deploy] })) };
    rendered = await renderWithApp(withCompanion, {
      manifest,
      locales,
      api: api as never,
      permissions: ["snippets.view"],
    });
    rendered.renderSlot("test.companion");
    fireEvent.contextMenu(await screen.findByText("Deploy"));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Run in all sessions" }),
    );
    await waitFor(() => {
      for (const [id, ip] of [
        ["tab-1", "10.0.0.7"],
        ["tab-2", "10.0.0.8"],
      ])
        expect(send).toHaveBeenCalledWith(
          id,
          `deploy ${ip}`,
          expect.anything(),
        );
    });
    sessions.length = 0;
  });
});

describe("snippets beside a terminal, more", () => {
  it("adds a snippet without leaving the terminal", async () => {
    const api = {
      get: vi.fn(async () => ({ data: [deploy] })),
      post: vi.fn(async () => ({ data: { id: 9 } })),
    };
    rendered = await renderWithApp(withCompanion, {
      manifest,
      locales,
      api: api as never,
      permissions: ["snippets.view", "snippets.create"],
    });
    rendered.renderSlot("test.companion");
    await screen.findByText("Deploy");
    fireEvent.click(screen.getByRole("button", { name: locales.newSnippet }));
    fireEvent.change(screen.getByPlaceholderText(locales.namePlaceholder), {
      target: { value: "Disk" },
    });
    fireEvent.change(screen.getByPlaceholderText(locales.commandPlaceholder), {
      target: { value: "df -h" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: locales.createSnippetButton }),
    );
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        "/",
        expect.objectContaining({ name: "Disk", content: "df -h" }),
      ),
    );
  });

  it("sends a snippet to every picked terminal", async () => {
    send.mockClear();
    const api = { get: vi.fn(async () => ({ data: [deploy] })) };
    rendered = await renderWithApp(withCompanion, {
      manifest,
      locales,
      api: api as never,
      permissions: ["snippets.view"],
    });
    rendered.app.registerAction("terminal.listSessions", () => [
      { id: "tab-1", label: "web", hostName: "web", ip: "10.0.0.7" },
      { id: "tab-2", label: "db", hostName: "db", ip: "10.0.0.8" },
    ]);
    rendered.renderSlot("test.companion");
    await screen.findByText("Deploy");
    fireEvent.click(
      screen.getByRole("button", { name: locales.targetTerminals }),
    );
    fireEvent.click(await screen.findByText(locales.selectAll));
    fireEvent.click(screen.getByText("Deploy"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenCalledWith("tab-1", "deploy 10.0.0.7", {
      run: true,
      reveal: false,
    });
    expect(send).toHaveBeenCalledWith("tab-2", "deploy 10.0.0.8", {
      run: true,
      reveal: false,
    });
  });
});

describe("snippets dashboard card", () => {
  it("lists snippets", async () => {
    const api = { get: vi.fn(async () => ({ data: [deploy] })) };
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: api as never,
      permissions: ["snippets.view"],
    });
    rendered.renderDashboardCard("snippets");
    expect(await screen.findByText("Deploy")).toBeTruthy();
  });
});

describe("snippets homepage widget", () => {
  it("registers and lists snippets", async () => {
    const api = { get: vi.fn(async () => ({ data: [deploy] })) };
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: api as never,
      permissions: ["snippets.view"],
    });
    expect(rendered.registered.extensions("homepage.widgets")).toEqual([
      "snippets_widget",
    ]);
    const view = rendered.renderExtension(
      "homepage.widgets",
      "snippets_widget",
      "view",
      { widget: { title: null }, config: { maxItems: 5 } },
    );
    expect(await screen.findByText("Deploy")).toBeTruthy();
    expect(view).toBeTruthy();
  });
});

it.each([true, false])(
  "gates the local companion on view permission (%s)",
  async (allowed) => {
    let options: any;
    const app = new Proxy(
      {},
      {
        get: (_target, key: string) => {
          if (key === "registerCompanion")
            return (_id: unknown, _component: unknown, value: unknown) => {
              options = value;
            };
          if (key === "hasPermission") return async () => allowed;
          if (key === "t") return (text: string) => text;
          return () => {};
        },
      },
    );
    plugin.activate(app as unknown as TermixApp);
    await Promise.resolve();
    expect(options.tabTypes).toContain("local-terminal");
    expect(options.when({ type: "local-terminal" }, undefined)).toBe(allowed);
    expect(options.when({ type: "terminal" }, undefined)).toBe(false);
  },
);

it("runs in the local companion with no fabricated host context", async () => {
  companionTabType = "local-terminal";
  send.mockClear();
  const text = "printf 'local text'";
  rendered = await renderWithApp(withCompanion, {
    manifest,
    locales,
    api: {
      get: vi.fn(async () => ({ data: [{ ...deploy, content: text }] })),
    } as never,
    permissions: ["snippets.view"],
  });
  rendered.renderSlot("test.companion");
  fireEvent.click(await screen.findByText("Deploy"));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith("tab-1", text, {
      run: true,
      reveal: true,
    }),
  );
});
