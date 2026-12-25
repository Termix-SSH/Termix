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
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && "from" in options
        ? `${key}(${String(options.from)},${String(options.target ?? "")})`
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
    { key: "allowedPaths", type: "multiselect", labelKey: "paths" },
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
