import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const saved = vi.hoisted(() => ({ value: null as string | null }));

vi.mock("@/api/open-tabs-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserPreferences: async () => ({ customKeybindings: saved.value }),
  saveUserPreferences: vi.fn(),
}));
const { default: ShortcutsPlace } =
  await import("@/settings/you/ShortcutsPlace");
const { SurfaceScope } = await import("@/components/surface/surface-scope");

function renderSettings() {
  return render(
    <SurfaceScope>
      <ShortcutsPlace />
    </SurfaceScope>,
  );
}
const {
  registerKeybindingAction,
  registerKeybindingDefault,
  resetKeybindingRegistry,
} = await import("@/registry/keybinding-registry");

afterEach(() => {
  cleanup();
  resetKeybindingRegistry();
  saved.value = null;
});

const combo = {
  key: "k",
  isCode: false,
  ctrl: true,
  alt: false,
  shift: false,
  meta: false,
};

describe("ShortcutsPlace", () => {
  it("lists registered defaults and keeps a binding whose plugin is off", async () => {
    registerKeybindingDefault({
      id: "default-x",
      pluginId: "sample",
      combo,
      descriptionKey: "sample:builtInX",
    });
    saved.value = JSON.stringify([
      {
        id: "a",
        combo,
        action: { type: "gone.action" },
        enabled: true,
        createdAt: "",
        updatedAt: "",
      },
    ]);
    renderSettings();
    expect(await screen.findByText("sample:builtInX")).toBeTruthy();
    expect(
      await screen.findByText("settings.shortcuts.unavailableAction"),
    ).toBeTruthy();
  });

  it("offers every registered action and draws the chosen one's editor", async () => {
    registerKeybindingAction({
      id: "sample.send",
      pluginId: "sample",
      labelKey: "sample:send",
      scope: "session",
      editor: () => <span>sample editor</span>,
    });
    renderSettings();
    fireEvent.click(await screen.findByText("settings.shortcuts.add"));
    Element.prototype.scrollIntoView ??= vi.fn();
    fireEvent.click(
      screen.getByRole("combobox", { name: "settings.shortcuts.action" }),
    );
    const action = await screen.findByRole("option", { name: "sample:send" });
    expect(screen.getAllByRole("option").length).toBeGreaterThan(1);
    fireEvent.click(action);
    expect(await screen.findByText("sample editor")).toBeTruthy();
  });
});
