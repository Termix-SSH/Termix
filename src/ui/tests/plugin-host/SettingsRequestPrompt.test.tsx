import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SettingsChangeResult } from "@/app-api";
import type {
  PluginSettingsContribution,
  PluginSummary,
} from "@/api/plugins-api";

const api = vi.hoisted(() => ({
  getPluginAdminSettings: vi.fn(
    async (_id: string): Promise<Record<string, unknown>> => ({}),
  ),
  getPluginUserSettings: vi.fn(
    async (_id: string): Promise<Record<string, unknown>> => ({}),
  ),
  updatePluginAdminSettings: vi.fn(
    async (
      _id: string,
      _values: Record<string, unknown>,
    ): Promise<Record<string, unknown>> => ({}),
  ),
  updatePluginUserSettings: vi.fn(
    async (
      _id: string,
      _values: Record<string, unknown>,
    ): Promise<Record<string, unknown>> => ({}),
  ),
}));

vi.mock("@/api/plugins-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/plugins-api")>()),
  ...api,
}));
vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => {} },
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && "from" in options
        ? `${key}(${String(options.from)},${String(options.target ?? "")})`
        : options && "count" in options
          ? `${key}(${String(options.count)})`
          : key,
  }),
}));

const { requestSettingsChange, useSettingsRequest } =
  await import("@/plugin-host/settings-request");
const { default: SettingsRequestPrompt } =
  await import("@/plugin-host/SettingsRequestPrompt");
const { PluginSettingsValidationError } = await import("@/api/plugins-api");
const { resetPluginStore, setPluginSummaries } =
  await import("@/plugin-host/plugin-store");

/** As the shell mounts it. */
function SettingsRequestPromptHost() {
  const open = useSettingsRequest();
  return open ? <SettingsRequestPrompt request={open} /> : null;
}

function summary(
  id: string,
  settings?: PluginSettingsContribution,
): PluginSummary {
  return {
    id,
    name: id,
    version: "1.0.0",
    enabled: true,
    state: "enabled",
    contributes: settings ? { settings } : null,
  };
}

const vault = summary("openbao-secrets", {
  admin: [
    {
      key: "allowedPaths",
      type: "multiselect",
      labelKey: "paths",
      options: [
        { value: "kv/a", labelKey: "kvA" },
        { value: "kv/b", labelKey: "kvB" },
      ],
    },
    { key: "hosts", type: "list", labelKey: "hosts" },
    { key: "allowedAppPaths", type: "json", secretKeys: ["password"] },
    { key: "address", type: "string", labelKey: "address" },
    { key: "token", type: "secret", labelKey: "token" },
    { key: "enabled", type: "boolean", labelKey: "enabled" },
    { key: "gateway", type: "json", secretKeys: ["password"] },
  ],
  user: [{ key: "theme", type: "string" }],
});

const request = {
  plugin: "openbao-secrets",
  scope: "admin" as const,
  values: {
    address: "https://bao.example:8200",
    token: "s.new-token",
    enabled: true,
  },
  reason: "Runbook 12, step 3",
};

/**
 * Starts a request and waits until its prompt is up. The answer comes back
 * wrapped, so awaiting this does not also wait for the person.
 */
async function ask(
  value: unknown = request,
  from = "runbooks",
): Promise<{ answer: Promise<SettingsChangeResult> }> {
  let answer!: Promise<SettingsChangeResult>;
  act(() => {
    answer = requestSettingsChange(from, value);
  });
  await screen.findByText("plugins.settingsRequest.title");
  return { answer };
}

const applyButton = () =>
  screen.getByText("plugins.settingsRequest.apply") as HTMLButtonElement;

async function apply() {
  await waitFor(() => expect(applyButton().disabled).toBe(false));
  act(() => applyButton().click());
}

beforeEach(() => {
  resetPluginStore();
  setPluginSummaries([vault, summary("runbooks")]);
  for (const fn of Object.values(api)) fn.mockReset();
  api.getPluginAdminSettings.mockResolvedValue({
    allowedPaths: [],
    address: "https://old.example:8200",
    token: { set: true },
    enabled: true,
    gateway: null,
  });
  api.getPluginUserSettings.mockResolvedValue({ theme: "dark" });
});

afterEach(() => {
  cleanup();
});

describe("requestSettingsChange", () => {
  it("answers no when the shell has no prompt mounted", async () => {
    await expect(requestSettingsChange("runbooks", request)).resolves.toEqual({
      ok: false,
      error: "Not available here",
    });
  });

  it("shows each field's value now and the new one, never a secret", async () => {
    render(<SettingsRequestPromptHost />);
    const { answer } = await ask();

    expect(
      screen.getByText(
        "plugins.settingsRequest.asks(runbooks:plugin.name,openbao-secrets:plugin.name)",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Runbook 12, step 3")).toBeTruthy();
    expect(
      screen.getByText("plugins.settingsRequest.scope.admin"),
    ).toBeTruthy();

    const address = document.querySelector(
      '[data-settings-request-field="address"]',
    )!;
    expect(address.textContent).toContain("openbao-secrets:address");
    expect(address.textContent).toContain("https://old.example:8200");
    expect(address.textContent).toContain("https://bao.example:8200");

    const token = document.querySelector(
      '[data-settings-request-field="token"]',
    )!;
    expect(token.textContent).toContain("plugins.settingsRequest.secretSet");
    expect(token.textContent).toContain("plugins.settingsRequest.secretNew");
    expect(document.body.textContent).not.toContain("s.new-token");

    const enabled = document.querySelector(
      '[data-settings-request-field="enabled"]',
    )!;
    expect(enabled.textContent).toContain("plugins.settingsRequest.noChange");

    act(() => screen.getByText("common.cancel").click());
    await expect(answer).resolves.toEqual({ ok: false, cancelled: true });
    expect(api.updatePluginAdminSettings).not.toHaveBeenCalled();
  });

  it("takes no Apply in the moment it opens", async () => {
    render(<SettingsRequestPromptHost />);
    await ask();
    act(() => applyButton().click());
    expect(api.updatePluginAdminSettings).not.toHaveBeenCalled();
    await waitFor(() => expect(applyButton().disabled).toBe(false));
  });

  it("saves on Apply and hands back only the asked keys", async () => {
    api.updatePluginAdminSettings.mockResolvedValue({
      allowedPaths: ["secret/other"],
      address: "https://bao.example:8200",
      token: { set: true },
      enabled: true,
      gateway: { host: "x" },
    });
    render(<SettingsRequestPromptHost />);
    const { answer } = await ask();

    await apply();
    await expect(answer).resolves.toEqual({
      ok: true,
      values: {
        address: "https://bao.example:8200",
        token: { set: true },
        enabled: true,
      },
    });
    expect(api.updatePluginAdminSettings).toHaveBeenCalledWith(
      "openbao-secrets",
      request.values,
    );
    expect(screen.queryByText("plugins.settingsRequest.title")).toBeNull();
  });

  it("writes user settings through the user route", async () => {
    api.updatePluginUserSettings.mockResolvedValue({ theme: "light" });
    render(<SettingsRequestPromptHost />);
    const { answer } = await ask({
      plugin: "openbao-secrets",
      scope: "user",
      values: { theme: "light" },
    });
    expect(screen.getByText("plugins.settingsRequest.scope.user")).toBeTruthy();
    await apply();
    await expect(answer).resolves.toEqual({
      ok: true,
      values: { theme: "light" },
    });
    expect(api.updatePluginUserSettings).toHaveBeenCalledWith(
      "openbao-secrets",
      { theme: "light" },
    );
    expect(api.updatePluginAdminSettings).not.toHaveBeenCalled();
  });

  it("passes core's refusals back per field", async () => {
    api.updatePluginAdminSettings.mockRejectedValue(
      new PluginSettingsValidationError({ address: "Must be an https URL" }),
    );
    render(<SettingsRequestPromptHost />);
    const { answer } = await ask();
    await apply();
    await expect(answer).resolves.toEqual({
      ok: false,
      errors: { address: "Must be an https URL" },
    });
  });

  it("hides the secret keys of a JSON field", async () => {
    render(<SettingsRequestPromptHost />);
    const { answer } = await ask({
      plugin: "openbao-secrets",
      scope: "admin",
      values: { gateway: { host: "gw", password: "hunter2" } },
    });
    const gateway = document.querySelector(
      '[data-settings-request-field="gateway"]',
    )!;
    expect(gateway.textContent).toContain('"host": "gw"');
    expect(document.body.textContent).not.toContain("hunter2");
    fireEvent.keyDown(window, { key: "Escape" });
    await expect(answer).resolves.toEqual({ ok: false, cancelled: true });
  });

  it("refuses without a prompt what core would refuse", async () => {
    render(<SettingsRequestPromptHost />);
    await expect(
      requestSettingsChange("runbooks", {
        plugin: "openbao-secrets",
        scope: "admin",
        values: { nope: 1, address: "x" },
      }),
    ).resolves.toEqual({
      ok: false,
      errors: { nope: "Not a settings field this plugin declares" },
    });
    await expect(
      requestSettingsChange("runbooks", { ...request, plugin: "missing" }),
    ).resolves.toEqual({ ok: false, error: "No such plugin" });
    await expect(
      requestSettingsChange("runbooks", { ...request, scope: "host" }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      requestSettingsChange("runbooks", { ...request, values: {} }),
    ).resolves.toMatchObject({ ok: false });
    expect(screen.queryByText("plugins.settingsRequest.title")).toBeNull();
  });

  it("says why when the person may not read the settings", async () => {
    api.getPluginAdminSettings.mockRejectedValue({
      response: { status: 403, data: { error: "Insufficient permissions" } },
    });
    render(<SettingsRequestPromptHost />);
    await expect(requestSettingsChange("runbooks", request)).resolves.toEqual({
      ok: false,
      error: "Insufficient permissions",
    });
    expect(screen.queryByText("plugins.settingsRequest.title")).toBeNull();
  });

  it("shows one prompt at a time", async () => {
    render(<SettingsRequestPromptHost />);
    const { answer: first } = await ask();
    await expect(requestSettingsChange("runbooks", request)).resolves.toEqual({
      ok: false,
      error: "Another settings request is open",
    });
    act(() => screen.getByText("common.cancel").click());
    await expect(first).resolves.toEqual({ ok: false, cancelled: true });
  });

  it("cancels when the shell goes away", async () => {
    const { unmount } = render(<SettingsRequestPromptHost />);
    const { answer } = await ask();
    unmount();
    await expect(answer).resolves.toEqual({ ok: false, cancelled: true });
  });
});

describe("list edits", () => {
  const field = (key: string) =>
    document.querySelector(`[data-settings-request-field="${key}"]`)!;
  const items = (key: string, kind: "added" | "removed") =>
    Array.from(
      field(key).querySelectorAll(`[data-settings-request-item="${kind}"]`),
    ).map((line) => line.lastChild!.textContent);

  beforeEach(() => {
    api.getPluginAdminSettings.mockResolvedValue({
      allowedPaths: ["kv/a"],
      hosts: ["a", "b", "c"],
      allowedAppPaths: [
        { app: "x", path: "a/b" },
        { path: "c/d", app: "y", password: "hunter2" },
      ],
      address: "https://old.example:8200",
      gateway: { host: "gw" },
    });
  });

  it("shows only the added and removed items of a list, and sends the edit", async () => {
    api.updatePluginAdminSettings.mockResolvedValue({
      hosts: ["a", "b", "d"],
      address: "https://old.example:8200",
    });
    render(<SettingsRequestPromptHost />);
    const { answer } = await ask({
      plugin: "openbao-secrets",
      scope: "admin",
      edits: { hosts: { add: ["d", "b"], remove: ["c"] } },
    });

    expect(items("hosts", "added")).toEqual(["d"]);
    expect(items("hosts", "removed")).toEqual(["c"]);
    expect(field("hosts").textContent).toContain(
      "plugins.settingsRequest.othersKept(2)",
    );
    expect(field("hosts").textContent).not.toContain(
      "plugins.settingsRequest.now",
    );

    const toggle = field("hosts").querySelector(
      "[data-settings-request-show-all]",
    ) as HTMLButtonElement;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(field("hosts").textContent).toContain("plugins.settingsRequest.now");
    expect(field("hosts").textContent).toContain("plugins.settingsRequest.new");

    await apply();
    // The list holds items the plugin never sent, so none of it goes back.
    await expect(answer).resolves.toEqual({ ok: true, values: {} });
    expect(api.updatePluginAdminSettings).toHaveBeenCalledWith(
      "openbao-secrets",
      { _edits: { hosts: { add: ["d"], remove: ["c"] } } },
    );
  });

  it("names multiselect items by their option label", async () => {
    render(<SettingsRequestPromptHost />);
    await ask({
      plugin: "openbao-secrets",
      scope: "admin",
      edits: { allowedPaths: { add: ["kv/b"], remove: ["kv/a"] } },
    });
    expect(items("allowedPaths", "added")).toEqual(["openbao-secrets:kvB"]);
    expect(items("allowedPaths", "removed")).toEqual(["openbao-secrets:kvA"]);
    expect(field("allowedPaths").textContent).not.toContain("othersKept");
  });

  it("matches JSON items with keys in any order and hides their secret keys", async () => {
    render(<SettingsRequestPromptHost />);
    await ask({
      plugin: "openbao-secrets",
      scope: "admin",
      edits: {
        allowedAppPaths: {
          add: [{ path: "a/b", app: "x" }],
          remove: [{ password: "hunter2", app: "y", path: "c/d" }],
        },
      },
    });
    expect(items("allowedAppPaths", "added")).toEqual([]);
    expect(items("allowedAppPaths", "removed")).toEqual([
      '{"path":"c/d","app":"y","password":"••••••"}',
    ]);
    expect(field("allowedAppPaths").textContent).toContain(
      "plugins.settingsRequest.othersKept(1)",
    );
    act(() =>
      (
        field("allowedAppPaths").querySelector(
          "[data-settings-request-show-all]",
        ) as HTMLButtonElement
      ).click(),
    );
    expect(document.body.textContent).not.toContain("hunter2");
  });

  it("marks an edit that changes nothing", async () => {
    render(<SettingsRequestPromptHost />);
    await ask({
      plugin: "openbao-secrets",
      scope: "admin",
      edits: { hosts: { add: ["a"], remove: ["z"] } },
    });
    expect(field("hosts").textContent).toContain(
      "plugins.settingsRequest.noChange",
    );
    expect(items("hosts", "added")).toEqual([]);
    expect(field("hosts").textContent).not.toContain("othersKept");
  });

  it("shows a whole new list as what changes", async () => {
    render(<SettingsRequestPromptHost />);
    await ask({
      plugin: "openbao-secrets",
      scope: "admin",
      values: { hosts: ["a", "b", "e"], address: "https://new.example" },
    });
    expect(items("hosts", "added")).toEqual(["e"]);
    expect(items("hosts", "removed")).toEqual(["c"]);
    expect(field("hosts").textContent).toContain(
      "plugins.settingsRequest.othersKept(2)",
    );
    expect(field("address").textContent).toContain("https://new.example");
  });

  it("says when only the order changes, and no change for a textarea list", async () => {
    api.getPluginAdminSettings.mockResolvedValue({
      hosts: "a\nb",
      allowedPaths: ["kv/a", "kv/b"],
    });
    render(<SettingsRequestPromptHost />);
    const { answer } = await ask({
      plugin: "openbao-secrets",
      scope: "admin",
      values: { hosts: ["a", "b"], allowedPaths: ["kv/b", "kv/a"] },
    });
    expect(field("hosts").textContent).toContain(
      "plugins.settingsRequest.noChange",
    );
    expect(field("allowedPaths").textContent).toContain(
      "plugins.settingsRequest.orderChanges",
    );
    expect(field("allowedPaths").textContent).not.toContain("othersKept");
    act(() => screen.getByText("common.cancel").click());
    await expect(answer).resolves.toEqual({ ok: false, cancelled: true });
  });

  it("saves only what the prompt showed, with the whole values", async () => {
    api.updatePluginAdminSettings.mockResolvedValue({
      address: "https://new.example",
      hosts: ["a", "b", "c", "d"],
    });
    render(<SettingsRequestPromptHost />);
    const { answer } = await ask({
      plugin: "openbao-secrets",
      scope: "admin",
      values: { address: "https://new.example" },
      // "z" is not there, so the prompt does not show it going.
      edits: { hosts: { add: ["d"], remove: ["z"] } },
    });
    await apply();
    await expect(answer).resolves.toEqual({
      ok: true,
      values: { address: "https://new.example" },
    });
    expect(api.updatePluginAdminSettings).toHaveBeenCalledWith(
      "openbao-secrets",
      {
        address: "https://new.example",
        _edits: { hosts: { add: ["d"], remove: [] } },
      },
    );
  });

  it("refuses a key that is no field name of JavaScript's own", async () => {
    render(<SettingsRequestPromptHost />);
    const answer = await requestSettingsChange("runbooks", {
      plugin: "openbao-secrets",
      scope: "admin",
      values: JSON.parse('{"__proto__": 1}'),
    });
    expect(answer.ok).toBe(false);
    expect(Object.keys(answer.errors ?? {})).toEqual(["__proto__"]);
    expect(screen.queryByText("plugins.settingsRequest.title")).toBeNull();
  });

  it("refuses without a prompt an edit that is not a list edit", async () => {
    render(<SettingsRequestPromptHost />);
    const refused = (value: unknown) =>
      requestSettingsChange("runbooks", {
        plugin: "openbao-secrets",
        scope: "admin",
        ...(value as object),
      });
    await expect(
      refused({ edits: { address: { add: ["x"] } } }),
    ).resolves.toEqual({
      ok: false,
      errors: { address: "Not a list setting" },
    });
    expect(api.getPluginAdminSettings).not.toHaveBeenCalled();
    await expect(
      refused({ edits: { gateway: { add: ["x"] } } }),
    ).resolves.toEqual({
      ok: false,
      errors: { gateway: "Not a list now" },
    });
    await expect(
      refused({
        values: { hosts: ["a"] },
        edits: { hosts: { add: ["b"] } },
      }),
    ).resolves.toEqual({
      ok: false,
      errors: { hosts: "In both values and edits" },
    });
    await expect(
      refused({ edits: { hosts: { add: [], remove: [] } } }),
    ).resolves.toEqual({
      ok: false,
      errors: { hosts: "An edit needs items to add or remove" },
    });
    await expect(refused({ edits: { hosts: { add: "b" } } })).resolves.toEqual({
      ok: false,
      errors: { hosts: "add must be a list" },
    });
    await expect(refused({})).resolves.toEqual({
      ok: false,
      error: "Ask for values or edits",
    });
    expect(screen.queryByText("plugins.settingsRequest.title")).toBeNull();
    expect(api.updatePluginAdminSettings).not.toHaveBeenCalled();
  });

  it("tells plugins that this core takes list edits", async () => {
    const { createPluginApp } = await import("@/plugin-host/app");
    const { createFrameApp } = await import("@/plugin-frame/frame-app");
    const manifest = { id: "runbooks", name: "Runbooks", contributes: {} };
    const shell = createPluginApp("runbooks", manifest as never, null);
    expect(shell.app.settingsChangeFeatures).toEqual({ listEdits: true });
    shell.dispose();
    const frame = createFrameApp({
      pluginId: "runbooks",
      role: "background",
      manifest: manifest as never,
      register: vi.fn(),
      unregister: vi.fn(),
      call: vi.fn(async () => null),
      api: {} as never,
      fetch: vi.fn() as never,
      wsUrl: vi.fn() as never,
    });
    expect(frame.app.settingsChangeFeatures).toEqual({ listEdits: true });
    frame.dispose();
  });
});
