import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import {
  renderWithApp,
  type RenderedPluginApp,
} from "../../../../backend/plugins/sdk/testing";
import type { PluginManifest } from "../../../../backend/plugins/sdk/manifest";
import type { PluginApiClient } from "@/app-api";
import * as plugin from "@/features/snippets/index";
import { manifest as manifestJson } from "../../../../backend/features/snippets/manifest.js";
import featureStringsJson from "@/locales/en.json";
const locales = featureStringsJson.features["snippets"];
import { toast } from "sonner";

const manifest = manifestJson as unknown as PluginManifest;
const PERMISSIONS = [
  "snippets.view",
  "snippets.create",
  "snippets.edit",
  "snippets.delete",
  "snippets.share",
];

const HOSTS = [
  { id: "5", name: "web-1", ip: "10.0.0.5", port: 22, username: "root" },
  {
    id: "6",
    name: "looked-at",
    ip: "10.0.0.6",
    port: 22,
    username: "root",
    isShared: true,
    permissionLevel: "view",
  },
];

function snippet(overrides: Record<string, unknown>) {
  return {
    id: 1,
    userId: "u1",
    name: "List files",
    content: "ls -la",
    description: null,
    folder: null,
    order: 0,
    hostFilter: null,
    isNote: false,
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
}

function fakeApi(snippets: unknown[], folders: unknown[] = []) {
  const api = {
    get: vi.fn(async (path: string): Promise<{ data: unknown }> => {
      if (path === "/folders") return { data: folders };
      if (path === "/share-targets/users")
        return { data: { users: [{ id: "u2", username: "bob" }] } };
      if (path === "/share-targets/roles") return { data: { roles: [] } };
      if (path.endsWith("/access")) return { data: [] };
      if (path === "/runs") return { data: { runs: [] } };
      return { data: snippets };
    }),
    post: vi.fn(async (path: string) => ({
      data: path === "/runs" ? { runId: "r1", jobId: "j1" } : {},
    })),
    put: vi.fn(async () => ({ data: {} })),
    patch: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  };
  return api as typeof api & PluginApiClient;
}

let rendered: RenderedPluginApp | null = null;

afterEach(async () => {
  await rendered?.deactivate();
  rendered = null;
});

async function renderPanel(api: PluginApiClient) {
  rendered = await renderWithApp(plugin, {
    manifest,
    locales,
    api,
    permissions: PERMISSIONS,
    hosts: HOSTS as never,
  });
  rendered.renderPanel("snippets", { active: true });
}

/** Picks a snippet in the tree so the right side shows it. */
async function pick(name: string) {
  fireEvent.click(await screen.findByText(name));
}

function withTerminals(
  app: RenderedPluginApp["app"],
  sessions: Array<Record<string, unknown>>,
  sent: Array<[string, string]>,
) {
  app.registerAction("terminal.listSessions", () => sessions);
  app.registerAction("terminal.sendToSession", ((id: string, text: string) => {
    sent.push([id, text]);
    return true;
  }) as never);
}

describe("snippets page", () => {
  it("lists root snippets and shows the command of the picked one", async () => {
    await renderPanel(fakeApi([snippet({})]));
    await pick("List files");
    expect(await screen.findByText("ls -la")).toBeTruthy();
  });

  it("shows empty folders and opens them on click", async () => {
    const api = fakeApi(
      [snippet({ id: 2, name: "Restart nginx", folder: "Web" })],
      [
        { id: 1, name: "Web", color: null, icon: "server" },
        { id: 2, name: "Empty", color: null, icon: null },
      ],
    );
    await renderPanel(api);
    fireEvent.click(await screen.findByText("Web"));
    expect(await screen.findByText("Restart nginx")).toBeTruthy();
    expect(screen.getByText("Empty")).toBeTruthy();
  });

  it("filters by content and opens matching folders", async () => {
    const api = fakeApi([
      snippet({ id: 1, name: "One", content: "uptime" }),
      snippet({ id: 2, name: "Two", content: "df -h", folder: "Disk" }),
    ]);
    await renderPanel(api);
    await screen.findByText("One");
    fireEvent.change(screen.getByPlaceholderText(locales.searchPlaceholder), {
      target: { value: "df" },
    });
    expect(await screen.findByText("Two")).toBeTruthy();
    expect(screen.queryByText("One")).toBeNull();
  });

  it("creates a snippet in the inline editor", async () => {
    const api = fakeApi([]);
    await renderPanel(api);
    await screen.findAllByText(locales.emptyTitle);
    fireEvent.click(
      screen.getAllByRole("button", { name: locales.newSnippet })[0],
    );
    fireEvent.change(screen.getByPlaceholderText(locales.namePlaceholder), {
      target: { value: "Uptime" },
    });
    fireEvent.change(screen.getByPlaceholderText(locales.commandPlaceholder), {
      target: { value: "uptime" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: locales.createSnippetButton }),
    );
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/", {
        name: "Uptime",
        content: "uptime",
        description: null,
        folder: null,
        isNote: false,
        hostFilter: null,
      }),
    );
    await waitFor(() =>
      expect(screen.queryByPlaceholderText(locales.namePlaceholder)).toBeNull(),
    );
  });

  it("offers folders that only exist on snippets in the editor", async () => {
    const api = fakeApi([snippet({ folder: "deploy" })]);
    await renderPanel(api);
    await screen.findByText("deploy");
    fireEvent.click(screen.getByRole("button", { name: locales.newSnippet }));
    fireEvent.click(screen.getByLabelText(locales.folderLabel));
    expect(
      (await screen.findAllByRole("option", { name: "deploy" })).length,
    ).toBeGreaterThan(0);
  });

  it("opens its page in Settings", async () => {
    await renderPanel(fakeApi([]));
    await screen.findAllByText(locales.emptyTitle);
    const menus = screen.getAllByRole("button", { name: "More actions" });
    fireEvent.pointerDown(menus[0], { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByText(locales.settingsTitle));
    expect(rendered!.shellCalls).toContainEqual({
      method: "openSingletonTab",
      args: ["settings", { data: { section: "plugin:snippets" } }],
    });
  });

  it("shares a snippet with a user", async () => {
    const api = fakeApi([snippet({})]);
    await renderPanel(api);
    await pick("List files");
    fireEvent.click(
      await screen.findByRole("button", { name: locales.shareSnippet }),
    );
    fireEvent.click(await screen.findByText("bob"));
    fireEvent.click(screen.getByRole("button", { name: /share with 1/i }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/1/share", {
        targetType: "user",
        targetUserId: "u2",
        expiresAt: null,
      }),
    );
    const notShared = await screen.findByText(locales.notSharedYet);
    fireEvent.keyDown(notShared, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByText(locales.notSharedYet)).toBeNull(),
    );
  });

  it("runs a snippet with target hosts on those hosts as one run", async () => {
    const api = fakeApi([snippet({ hostFilter: "[5]" })]);
    await renderPanel(api);
    await pick("List files");
    expect(await screen.findByText("web-1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: locales.runOnHosts }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Run on 1 host" }),
    );
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/runs", {
        snippetId: 1,
        hostIds: [5],
        inputValues: undefined,
      }),
    );
    expect(
      await screen.findByRole("table", { name: locales.runs.title }),
    ).toBeTruthy();
  });

  it("leaves out hosts shared without edit access", async () => {
    await renderPanel(fakeApi([snippet({ hostFilter: "[5,6]" })]));
    await pick("List files");
    expect(await screen.findByText("web-1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: locales.runOnHosts }));
    await screen.findByRole("button", { name: "Run on 1 host" });
    expect(screen.queryByText("looked-at")).toBeNull();
  });

  it("opens a run from a job link", async () => {
    const api = fakeApi([]);
    api.get.mockImplementation(async (path: string) => {
      if (path === "/runs")
        return {
          data: {
            runs: [
              {
                id: "r9",
                jobId: "j9",
                snippetId: 1,
                snippetName: "List files",
                startedAt: "2026-12-16T10:00:00Z",
                endedAt: "2026-12-16T10:00:01Z",
                state: "done",
                hosts: [
                  {
                    hostId: 5,
                    hostName: "web-1",
                    state: "ok",
                    exitCode: 0,
                    output: "up 3 days",
                    error: null,
                    durationMs: 900,
                  },
                ],
              },
            ],
          },
        };
      return { data: [] };
    });
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api,
      permissions: PERMISSIONS,
    });
    rendered.renderPanel("snippets", {
      active: true,
      tabData: { runId: "r9" },
    } as never);
    expect(await screen.findByText("up 3 days")).toBeTruthy();
    expect(
      screen.getByRole("table", { name: locales.runs.hostsLabel }),
    ).toBeTruthy();
  });

  it("reorders snippets by dragging", async () => {
    const api = fakeApi([
      snippet({ id: 1, name: "First", order: 0 }),
      snippet({ id: 2, name: "Second", order: 1 }),
    ]);
    await renderPanel(api);
    const row = (name: string) =>
      screen.getByText(name).closest("[draggable]") as HTMLElement;
    await screen.findByText("First");
    const dataTransfer = {
      data: {} as Record<string, string>,
      types: [] as string[],
      setData(type: string, value: string) {
        this.data[type] = value;
        this.types.push(type);
      },
      getData(type: string) {
        return this.data[type] ?? "";
      },
      effectAllowed: "",
    };
    fireEvent.dragStart(row("Second"), { dataTransfer });
    fireEvent.dragOver(row("First"), { dataTransfer });
    fireEvent.drop(row("First"), { dataTransfer });
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith("/reorder", {
        snippets: [
          { id: 2, order: 0, folder: "" },
          { id: 1, order: 1, folder: "" },
        ],
      }),
    );
  });
});

describe("snippet secrets", () => {
  it("adds a secret from the Secrets view", async () => {
    const api = fakeApi([]);
    await renderPanel(api);
    await screen.findAllByText(locales.emptyTitle);
    fireEvent.click(screen.getByRole("tab", { name: locales.secrets.title }));
    fireEvent.click(
      await screen.findByRole("button", { name: locales.secrets.add }),
    );
    fireEvent.change(screen.getByLabelText(locales.secrets.name), {
      target: { value: "db_pass" },
    });
    fireEvent.change(screen.getByLabelText(locales.secrets.value), {
      target: { value: "hunter2" },
    });
    fireEvent.click(screen.getByRole("button", { name: locales.secrets.save }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/secrets", {
        name: "DB_PASS",
        value: "hunter2",
        description: null,
      }),
    );
  });
});

describe("snippet target terminals", () => {
  it("runs a snippet in every picked terminal", async () => {
    const sent: Array<[string, string]> = [];
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: fakeApi([snippet({})]),
      permissions: PERMISSIONS,
      hosts: HOSTS as never,
    });
    withTerminals(
      rendered.app,
      [
        { id: "s1", label: "web-1", hostName: "web-1" },
        { id: "s2", label: "web-2", hostName: "web-2" },
      ],
      sent,
    );
    rendered.renderPanel("snippets", { active: true });
    await pick("List files");
    fireEvent.click(await screen.findByText(locales.selectAll));
    fireEvent.click(screen.getByRole("button", { name: locales.run }));
    await waitFor(() =>
      expect(sent).toEqual([
        ["s1", "ls -la"],
        ["s2", "ls -la"],
      ]),
    );
  });

  it("runs a snippet with target hosts in the picked terminals instead", async () => {
    const sent: Array<[string, string]> = [];
    const api = fakeApi([snippet({ hostFilter: "[5]" })]);
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api,
      permissions: PERMISSIONS,
      hosts: HOSTS as never,
    });
    withTerminals(
      rendered.app,
      [
        { id: "s1", label: "web-1", hostName: "web-1" },
        { id: "s2", label: "web-2", hostName: "web-2" },
      ],
      sent,
    );
    rendered.renderPanel("snippets", { active: true });
    await pick("List files");
    fireEvent.click(await screen.findByText(locales.selectAll));
    fireEvent.click(screen.getByRole("button", { name: locales.run }));
    await waitFor(() =>
      expect(sent).toEqual([
        ["s1", "ls -la"],
        ["s2", "ls -la"],
      ]),
    );
    expect(api.post).not.toHaveBeenCalledWith("/runs", expect.anything());
  });

  it("runs in the panel's target terminal with no terminals picked", async () => {
    const sent: Array<[string, string]> = [];
    const sendToActive = vi.fn(() => false);
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: fakeApi([snippet({ content: "echo $HOST" })]),
      permissions: PERMISSIONS,
      hosts: HOSTS as never,
    });
    withTerminals(
      rendered.app,
      [{ id: "s1", label: "web-1", hostName: "web-1" }],
      sent,
    );
    rendered.app.registerAction("terminal.sendToActive", sendToActive as never);
    rendered.renderPanel("snippets", {
      active: true,
      targetTab: { id: "s1", type: "terminal", label: "web-1", host: HOSTS[0] },
    } as never);
    // Double click runs straight from the tree.
    fireEvent.doubleClick(await screen.findByText("List files"));
    await waitFor(() => expect(sent).toEqual([["s1", "echo 10.0.0.5"]]));
    expect(sendToActive).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "targets a local tab without falling back when accepted=%s",
    async (accepted) => {
      const content = "printf 'first\nsecond'";
      const send = vi.fn(() => accepted);
      const active = vi.fn(() => true);
      rendered = await renderWithApp(plugin, {
        manifest,
        locales,
        api: fakeApi([snippet({ content })]),
        permissions: PERMISSIONS,
      });
      rendered.app.registerAction("terminal.listSessions", () => [
        { id: "local", kind: "local", hostId: null, label: "Local" },
      ]);
      rendered.app.registerAction("terminal.sendToSession", send as never);
      rendered.app.registerAction("terminal.sendToActive", active as never);
      rendered.renderPanel("snippets", {
        active: true,
        targetTab: { id: "local", type: "local-terminal", label: "Local" },
      } as never);
      const error = vi.spyOn(toast, "error");
      await pick("List files");
      fireEvent.click(screen.getByRole("button", { name: locales.run }));
      await waitFor(() =>
        expect(send).toHaveBeenCalledWith("local", content, {
          run: true,
          reveal: true,
        }),
      );
      if (!accepted)
        await waitFor(() =>
          expect(error).toHaveBeenCalledWith(locales.noTerminalTabsOpen),
        );
      expect(active).not.toHaveBeenCalled();
      error.mockRestore();
    },
  );

  it("shows an error when no terminal takes the snippet", async () => {
    rendered = await renderWithApp(plugin, {
      manifest,
      locales,
      api: fakeApi([snippet({})]),
      permissions: PERMISSIONS,
      hosts: HOSTS as never,
    });
    rendered.app.registerAction("terminal.listSessions", () => []);
    rendered.app.registerAction(
      "terminal.sendToActive",
      (() => false) as never,
    );
    rendered.renderPanel("snippets", { active: true });
    const error = vi.spyOn(toast, "error");
    await pick("List files");
    fireEvent.click(screen.getByRole("button", { name: locales.run }));
    await waitFor(() =>
      expect(error).toHaveBeenCalledWith(locales.noTerminalTabsOpen),
    );
    error.mockRestore();
  });
});

describe("snippet actions", () => {
  it("are always in reach on each row", async () => {
    await renderPanel(fakeApi([snippet({})]));
    const row = (await screen.findByText("List files")).closest(
      "[data-slot=list-row]",
    ) as HTMLElement;
    expect(row.querySelector("[aria-label='More actions']")).toBeTruthy();
  });

  const items = async () =>
    (await screen.findAllByRole("menuitem")).map((item) => item.textContent);

  it("offers what can be done with a snippet and with a folder", async () => {
    const api = fakeApi([snippet({ folder: "Web" })]);
    await renderPanel(api);
    await screen.findByText("Web");
    // The folder's button stands before its snippets'.
    fireEvent.keyDown(
      screen.getAllByRole("button", { name: "More actions" })[1],
      {
        key: "Enter",
      },
    );
    expect(await items()).toEqual([
      locales.addSnippetHere,
      locales.editFolderTitle,
      locales.shareFolder,
      locales.deleteFolder,
    ]);
    fireEvent.click(screen.getByText(locales.editFolderTitle));
    expect(await screen.findByDisplayValue("Web")).toBeTruthy();
  });

  it("opens the editor and sharing from a row", async () => {
    await renderPanel(fakeApi([snippet({})]));
    fireEvent.contextMenu(await screen.findByText("List files"));
    expect(await items()).toEqual([
      locales.run,
      locales.runInAll,
      locales.editSnippetTitle,
      locales.shareSnippet,
      locales.deleteSnippet,
    ]);
    fireEvent.click(screen.getByText(locales.editSnippetTitle));
    expect(await screen.findByDisplayValue("ls -la")).toBeTruthy();
  });

  it("only runs a snippet someone else shared", async () => {
    await renderPanel(fakeApi([snippet({ isShared: true })]));
    fireEvent.contextMenu(await screen.findByText("List files"));
    expect(await items()).toEqual([locales.run, locales.runInAll]);
  });

  it("asks for no inputs when there is no terminal to run in", async () => {
    await renderPanel(fakeApi([snippet({ content: "echo $INPUT_1" })]));
    const error = vi.spyOn(toast, "error");
    await pick("List files");
    fireEvent.click(screen.getByRole("button", { name: locales.run }));
    expect(error).toHaveBeenCalledWith(locales.noTerminalTabsOpen);
    expect(screen.queryByRole("textbox", { name: /Input 1/ })).toBeNull();
    error.mockRestore();
  });
});
