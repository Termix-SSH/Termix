import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const save = vi.hoisted(() => vi.fn(async (next: unknown) => next));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}));
vi.mock("@/api/rbac-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRoles: async () => ({
    roles: [{ name: "operator", displayName: "Operator" }],
  }),
}));
vi.mock("@/lib/role-label", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  roleLabel: (_t: unknown, name: string) => name,
}));
vi.mock("@/sidebar/rail-items", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useRailItems: () => [
    { id: "hosts", labelKey: "nav.hosts" },
    {
      id: "snippets",
      labelKey: "Snippets",
      pluginId: "snippets",
      simplePreset: true,
    },
    { id: "docker", labelKey: "Docker", pluginId: "docker" },
    {
      id: "alerts",
      labelKey: "Alerts",
      pluginId: "alerts",
      simplePreset: true,
    },
  ],
}));
vi.mock("@/shell/interface-defaults", () => ({
  useInterfaceDefaults: () => ({
    defaults: { everyone: null, roles: {} },
    loaded: true,
    save,
  }),
}));

import { EveryoneDefaults } from "@/settings/you/EveryoneDefaults";

afterEach(() => {
  cleanup();
  save.mockClear();
});

describe("InterfaceDefaultsSettings", () => {
  it("starts from the apps people get without defaults and saves a change", async () => {
    render(<EveryoneDefaults />);
    const snippets = screen.getByRole("checkbox", { name: "Snippets" });
    expect(snippets.getAttribute("aria-checked")).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "common.save" })
        .hasAttribute("disabled"),
    ).toBe(true);

    await userEvent.click(screen.getByRole("checkbox", { name: "Docker" }));
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));
    expect(save).toHaveBeenCalledWith({
      everyone: {
        preset: "balanced",
        pins: ["snippets", "docker"],
        locked: false,
      },
      roles: {},
    });
  });

  it("leaves out alerts, which are on the bell and can't be pinned", () => {
    render(<EveryoneDefaults />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.queryByRole("checkbox", { name: "Alerts" })).toBeNull();
  });

  it("gives a role its own defaults, starting from everyone's", async () => {
    render(<EveryoneDefaults />);
    await userEvent.click(
      screen.getByRole("combobox", {
        name: "settings.interfaceDefaults.setFor",
      }),
    );
    await userEvent.click(
      await screen.findByRole("option", { name: "Operator" }),
    );
    expect(
      screen.getByText("settings.interfaceDefaults.inherits"),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("radio", {
        name: "settings.interfaceDefaults.advanced",
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const saved = save.mock.calls[0][0] as {
      everyone: unknown;
      roles: Record<string, { preset: string }>;
    };
    expect(saved.everyone).toBeNull();
    expect(saved.roles.operator.preset).toBe("advanced");
  });
});

vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
