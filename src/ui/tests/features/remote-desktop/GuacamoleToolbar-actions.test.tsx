import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GuacamoleToolbar } from "@/features/remote-desktop/GuacamoleToolbar.js";
import type { GuacamoleDisplayHandle } from "@/features/remote-desktop/GuacamoleDisplay.js";
import { DEFAULT_TOOLBAR_SETTINGS } from "@/features/remote-desktop/toolbar-settings.js";

const state = vi.hoisted(() => ({
  confirm: vi.fn(),
  signOut: vi.fn(),
  toggle: vi.fn(),
  recording: { available: false, recording: false, forced: false },
  info: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("sonner", () => ({
  toast: { info: state.info, success: state.success, error: state.error },
}));
vi.mock("@/components/surface/surface-hooks.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => state.confirm,
}));
vi.mock(
  "@/features/remote-desktop/session-actions.ts",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    signOutOfWindows: state.signOut,
    useSessionRecording: () => ({ ...state.recording, toggle: state.toggle }),
  }),
);

const ALL_ON_BAR = {
  ...DEFAULT_TOOLBAR_SETTINGS,
  buttons: { order: [], hidden: [] },
};
const display = {
  current: { isConnected: () => true, sendKey: vi.fn() },
} as unknown as React.RefObject<GuacamoleDisplayHandle>;

function bar(
  props: Partial<React.ComponentProps<typeof GuacamoleToolbar>> = {},
) {
  return render(
    <GuacamoleToolbar
      displayRef={display}
      protocol="rdp"
      settings={ALL_ON_BAR}
      {...props}
    />,
  );
}

const button = (view: ReturnType<typeof bar>, name: string) =>
  view.getByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
  state.recording = { available: false, recording: false, forced: false };
});

describe("GuacamoleToolbar actions", () => {
  it("switches view only and drops the clipboard buttons while on", () => {
    const onToggleViewOnly = vi.fn();
    const view = bar({ viewOnly: true, onToggleViewOnly });
    fireEvent.click(button(view, "remoteDesktop.toolbar.viewOnlyOn"));
    expect(onToggleViewOnly).toHaveBeenCalledTimes(1);
    expect(
      view.queryByRole("button", {
        name: "remoteDesktop.toolbar.items.paste",
      }),
    ).toBeNull();
  });

  it.each([true, false])(
    "signs out of Windows only after yes (%s)",
    async (yes) => {
      state.confirm.mockResolvedValue(yes);
      const view = bar();
      fireEvent.click(button(view, "remoteDesktop.toolbar.items.logoff"));
      await waitFor(() => expect(state.confirm).toHaveBeenCalled());
      await Promise.resolve();
      expect(state.signOut).toHaveBeenCalledTimes(yes ? 1 : 0);
    },
  );

  it("says when recording could not be switched", async () => {
    state.recording = { available: true, recording: false, forced: false };
    state.toggle.mockResolvedValue(false);
    const view = bar();
    fireEvent.click(button(view, "remoteDesktop.toolbar.recordStart"));
    await waitFor(() =>
      expect(state.error).toHaveBeenCalledWith(
        "remoteDesktop.toolbar.recordFailed",
      ),
    );
  });

  it("says when recording stopped", async () => {
    state.recording = { available: true, recording: true, forced: false };
    state.toggle.mockResolvedValue(true);
    const view = bar();
    fireEvent.click(button(view, "remoteDesktop.toolbar.recordStop"));
    await waitFor(() =>
      expect(state.success).toHaveBeenCalledWith(
        "remoteDesktop.toolbar.recordStopped",
      ),
    );
  });

  it("does not stop a recording the server requires", () => {
    state.recording = { available: true, recording: true, forced: true };
    const view = bar();
    fireEvent.click(button(view, "remoteDesktop.toolbar.recordRequiredLabel"));
    expect(state.info).toHaveBeenCalledWith(
      "remoteDesktop.toolbar.recordRequired",
    );
    expect(state.toggle).not.toHaveBeenCalled();
  });

  it("changes the picture quality and keeps the sound", async () => {
    const onChoicesChange = vi.fn();
    const view = bar({
      choices: { quality: "auto", sound: false },
      onChoicesChange,
    });
    fireEvent.keyDown(button(view, "remoteDesktop.toolbar.display"), {
      key: "Enter",
    });
    fireEvent.click(await view.findByText("remoteDesktop.toolbar.qualityLow"));
    expect(onChoicesChange).toHaveBeenCalledWith({
      quality: "low",
      sound: false,
    });
  });
});
