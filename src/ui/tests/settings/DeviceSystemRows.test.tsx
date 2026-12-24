import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DeviceSystemAdvanced,
  DeviceSystemRows,
} from "@/settings/you/DeviceSystemRows";
import { useSystemSettings } from "@/settings/you/use-system-settings";
import { acceleratorOf } from "@/settings/you/accelerator";

const features = {
  notifications: { supported: true, on: true },
  startAtLogin: { supported: true, on: true, inTray: false, blocked: null },
  hostShortcuts: { kind: "jumpList", on: true },
  quickTerminal: { keys: "Control+Alt+T", state: "taken" },
};

const press = (patch: Partial<KeyboardEvent>) => ({
  key: "",
  code: "",
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...patch,
});

afterEach(() => {
  delete (window as { electronAPI?: unknown }).electronAPI;
});

describe("a key press as a global shortcut", () => {
  it("names it the way Electron does", () => {
    expect(
      acceleratorOf(press({ key: "t", ctrlKey: true, altKey: true }), false),
    ).toBe("Control+Alt+T");
    // Alt changes what a macOS key types.
    expect(
      acceleratorOf(press({ key: "†", code: "KeyT", altKey: true }), true),
    ).toBe("Alt+T");
    expect(
      acceleratorOf(press({ code: "Backquote", metaKey: true }), false),
    ).toBe("Super+`");
    expect(acceleratorOf(press({ code: "F12" }), false)).toBe("F12");
  });

  it("refuses what would get in the way of typing", () => {
    expect(acceleratorOf(press({ key: "t" }), false)).toBeNull();
    expect(
      acceleratorOf(press({ key: "T", shiftKey: true }), false),
    ).toBeNull();
    expect(
      acceleratorOf(press({ code: "ShiftLeft", ctrlKey: true }), false),
    ).toBeNull();
  });
});

function Rows() {
  const system = useSystemSettings();
  return (
    <>
      <DeviceSystemRows {...system} />
      <DeviceSystemAdvanced {...system} />
    </>
  );
}

describe("the system rows of This device", () => {
  it("shows what the system has and saves changes", async () => {
    const set = vi.fn(async () => features);
    (window as { electronAPI?: unknown }).electronAPI = {
      system: { get: async () => features, set },
    };
    render(<Rows />);
    await screen.findByText("deviceSystem.shortcutTaken");
    expect(screen.getByText("deviceSystem.jumpList")).toBeTruthy();

    for (const control of [
      ...screen.getAllByRole("switch").slice(0, 2),
      screen.getByRole("checkbox"),
      screen.getAllByRole("switch")[2],
    ]) {
      fireEvent.click(control);
    }
    await waitFor(() => expect(set).toHaveBeenCalledTimes(4));
    expect(set.mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      { notifications: false },
      { startAtLogin: false },
      { startInTray: true },
      { hostShortcuts: false },
    ]);

    const field = screen.getByRole("textbox");
    fireEvent.keyDown(field, { key: "k", code: "KeyK", ctrlKey: true });
    expect(set).toHaveBeenLastCalledWith({ quickTerminalKeys: "Control+K" });
    fireEvent.click(screen.getByText("deviceSystem.shortcutClear"));
    expect(set).toHaveBeenLastCalledWith({ quickTerminalKeys: "" });
  });

  it("shows nothing without the desktop app", () => {
    const view = render(<Rows />);
    expect(view.container.textContent).toBe("");
  });
});
