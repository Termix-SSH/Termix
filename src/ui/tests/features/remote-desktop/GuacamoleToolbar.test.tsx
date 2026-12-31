import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GuacamoleToolbar } from "@/features/remote-desktop/GuacamoleToolbar.js";
import type { GuacamoleDisplayHandle } from "@/features/remote-desktop/GuacamoleDisplay.js";
import { NOTHING } from "@/features/remote-desktop/local-paste.js";
import type { MonitorWindows } from "@/features/remote-desktop/monitor-windows.js";
import { DEFAULT_TOOLBAR_SETTINGS } from "@/features/remote-desktop/toolbar-settings.js";

// Key buttons sit in the Keys menu unless the host puts them on the bar.
const KEYS_ON_BAR = {
  ...DEFAULT_TOOLBAR_SETTINGS,
  buttons: { order: [], hidden: [] },
};

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const saveFile = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-file", () => ({ saveFile }));

function display(overrides: Partial<GuacamoleDisplayHandle> = {}) {
  return {
    current: {
      disconnect: vi.fn(),
      isConnected: () => true,
      sendKey: vi.fn(),
      sendMouse: vi.fn(),
      setClipboard: vi.fn(),
      paste: vi.fn(),
      readCopied: () => vi.fn(),
      getFilesystem: () => null,
      picture: () => null,
      uploadFile: async () => {},
      zoomIn: vi.fn(() => 1.25),
      zoomOut: vi.fn(() => 0.75),
      resetZoom: vi.fn(() => 1),
      openSoftKeyboard: vi.fn(),
      closeSoftKeyboard: vi.fn(),
      isSoftKeyboardOpen: () => false,
      setViewOnly: vi.fn(),
      selectDisplay: vi.fn(),
      ...overrides,
    } satisfies GuacamoleDisplayHandle,
  } as React.RefObject<GuacamoleDisplayHandle>;
}

describe("GuacamoleToolbar", () => {
  it("pastes local text from the toolbar", async () => {
    const ref = display();
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: async () => "local clipboard" },
    });
    try {
      const { getByRole } = render(
        <GuacamoleToolbar displayRef={ref} protocol="rdp" />,
      );
      fireEvent.click(
        getByRole("button", { name: "remoteDesktop.toolbar.items.paste" }),
      );
      await waitFor(() =>
        expect(ref.current.paste).toHaveBeenCalledWith({
          ...NOTHING,
          text: "local clipboard",
        }),
      );
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("types the clipboard as keys, but not a whole file", async () => {
    let text = "ok";
    vi.stubGlobal("navigator", {
      userAgent: "",
      clipboard: { readText: async () => text },
    });
    try {
      const ref = display();
      const { getByRole } = render(
        <GuacamoleToolbar
          displayRef={ref}
          protocol="vnc"
          settings={KEYS_ON_BAR}
        />,
      );
      const button = getByRole("button", {
        name: "remoteDesktop.toolbar.items.typeClipboard",
      });
      fireEvent.click(button);
      await waitFor(() =>
        expect(vi.mocked(ref.current.sendKey).mock.calls).toEqual([
          [0x6f, true],
          [0x6f, false],
          [0x6b, true],
          [0x6b, false],
        ]),
      );
      text = "x".repeat(4001);
      fireEvent.click(button);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(ref.current.sendKey).toHaveBeenCalledTimes(4);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("pastes a copied picture when there is no text", async () => {
    const ref = display();
    const picture = new Blob(["png"], { type: "image/png" });
    vi.stubGlobal("navigator", {
      userAgent: "",
      clipboard: {
        readText: async () => "",
        read: async () => [
          { types: ["image/png"], getType: async () => picture },
        ],
      },
    });
    try {
      const { getByRole } = render(
        <GuacamoleToolbar displayRef={ref} protocol="rdp" />,
      );
      fireEvent.click(
        getByRole("button", { name: "remoteDesktop.toolbar.items.paste" }),
      );
      await waitFor(() =>
        expect(ref.current.paste).toHaveBeenCalledWith({
          ...NOTHING,
          picture,
        }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("brings files copied in the session, while there are some", async () => {
    const read = vi.fn(async () => new Blob(["x"]));
    const ref = display({ readCopied: vi.fn(() => read) });
    const copied = {
      id: "1",
      files: [
        { path: "a.txt", size: 1, modified: 0, directory: false },
        { path: "folder", size: 0, modified: 0, directory: true },
      ],
    };
    const name = "remoteDesktop.clipboard.downloadFiles";
    const view = render(<GuacamoleToolbar displayRef={ref} protocol="rdp" />);
    expect(view.queryByRole("button", { name })).toBeNull();
    view.rerender(
      <GuacamoleToolbar displayRef={ref} protocol="rdp" copiedFiles={copied} />,
    );
    fireEvent.click(view.getByRole("button", { name }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledOnce());
    expect(ref.current.readCopied).toHaveBeenCalledWith(copied);
    expect(saveFile.mock.calls[0][0]).toBe("a.txt");
  });

  it("opens and closes windows for the monitors of an RDP session", async () => {
    const state = {
      windows: [],
      choices: [
        { key: "window-1", number: 2, width: 1280, height: 800, id: 1 },
        { key: "screen-2", number: 3, width: 1920, height: 1080, screen: 2 },
      ],
      canAdd: true,
      placesWindows: true,
    };
    const add = vi.fn(() => true);
    const close = vi.fn();
    const monitorWindows = {
      subscribe: () => () => {},
      getState: () => state,
      add,
      close,
    } as unknown as MonitorWindows;
    const bar = (viewOnly: boolean) => (
      <GuacamoleToolbar
        displayRef={display()}
        protocol="rdp"
        monitorWindows={monitorWindows}
        viewOnly={viewOnly}
      />
    );
    const view = render(bar(false));
    const name = "remoteDesktop.toolbar.items.monitors";
    const open = async () => {
      fireEvent.keyDown(view.getByRole("button", { name }), { key: "Enter" });
      return view.findAllByRole("menuitemcheckbox");
    };
    let items = await open();
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
    ]);
    fireEvent.click(items[0]);
    expect(close).toHaveBeenCalledWith(1);
    items = await open();
    fireEvent.click(items[1]);
    expect(add).toHaveBeenCalledWith(state.choices[1]);
    await open();
    fireEvent.click(view.getByText("remoteDesktop.monitors.add"));
    expect(add).toHaveBeenLastCalledWith(undefined);

    view.rerender(bar(true));
    expect(view.queryByRole("button", { name })).toBeNull();
    view.unmount();

    // A phone has no room for a second window.
    const width = window.innerWidth;
    window.innerWidth = 390;
    try {
      expect(render(bar(false)).queryByRole("button", { name })).toBeNull();
    } finally {
      window.innerWidth = width;
    }
  });

  it("saves or copies the picture, as far as the host allows", async () => {
    const copied: unknown[] = [];
    const png = new Blob(["png"], { type: "image/png" });
    const canvas = {
      toBlob: (done: (blob: Blob) => void) => done(png),
    } as unknown as HTMLCanvasElement;
    const ref = display({ picture: () => canvas });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(readonly items: Record<string, Promise<Blob>>) {}
      },
    );
    vi.stubGlobal("navigator", {
      ...navigator,
      userAgent: navigator.userAgent,
      clipboard: { write: async (items: unknown[]) => copied.push(...items) },
    });
    const name = "remoteDesktop.toolbar.items.screenshot";
    const save = "remoteDesktop.toolbar.screenshotSave";
    const copy = "remoteDesktop.toolbar.screenshotCopy";
    const limits = (download: boolean, copy: boolean) => (
      <GuacamoleToolbar
        displayRef={ref}
        protocol="vnc"
        limits={{ download, copy }}
      />
    );
    try {
      const view = render(limits(false, true));
      fireEvent.keyDown(view.getByRole("button", { name }), { key: "Enter" });
      expect(view.queryByText(save)).toBeNull();
      fireEvent.click(view.getByText(copy));
      await waitFor(() => expect(copied).toHaveLength(1));
      expect(
        await (copied[0] as { items: Record<string, Promise<Blob>> }).items[
          "image/png"
        ],
      ).toBe(png);

      view.rerender(limits(true, false));
      fireEvent.keyDown(view.getByRole("button", { name }), { key: "Enter" });
      expect(view.getByText(save)).toBeTruthy();
      expect(view.queryByText(copy)).toBeNull();

      view.rerender(limits(false, false));
      expect(view.queryByRole("button", { name, hidden: true })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("lists menu entries in the More menu itself on a phone", async () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    // Every box as wide as the row, so nothing fits next to More.
    const box = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 100, 20));
    try {
      const view = render(
        <GuacamoleToolbar displayRef={display()} protocol="vnc" />,
      );
      fireEvent.keyDown(
        view.getByRole("button", { name: "remoteDesktop.toolbar.more" }),
        { key: "Enter" },
      );
      expect(
        await view.findByText("remoteDesktop.toolbar.screenshotSave"),
      ).toBeTruthy();
    } finally {
      box.mockRestore();
      window.innerWidth = width;
    }
  });

  it("has a Share button only for a session that can be shared", () => {
    const onShare = vi.fn();
    const ref = display();
    const name = "remoteDesktop.toolbar.items.share";
    const { getByRole, queryByRole, rerender } = render(
      <GuacamoleToolbar displayRef={ref} protocol="rdp" />,
    );
    expect(queryByRole("button", { name })).toBeNull();
    rerender(
      <GuacamoleToolbar displayRef={ref} protocol="rdp" onShare={onShare} />,
    );
    fireEvent.click(getByRole("button", { name }));
    expect(onShare).toHaveBeenCalled();
  });

  it("sends system key shortcuts and Ctrl+Alt+Del", () => {
    const ref = display();
    const sendKey = ref.current!.sendKey as ReturnType<typeof vi.fn>;
    const { getByRole } = render(
      <GuacamoleToolbar
        displayRef={ref}
        protocol="rdp"
        metaKeyFamily="win"
        settings={KEYS_ON_BAR}
      />,
    );

    fireEvent.click(
      getByRole("button", { name: "remoteDesktop.toolbar.winL" }),
    );
    expect(sendKey.mock.calls).toEqual([
      [0xffeb, true],
      [0x006c, true],
      [0x006c, false],
      [0xffeb, false],
    ]);

    sendKey.mockClear();
    fireEvent.click(
      getByRole("button", { name: "remoteDesktop.toolbar.winKey" }),
    );
    expect(sendKey.mock.calls).toEqual([
      [0xffeb, true],
      [0xffeb, false],
    ]);

    sendKey.mockClear();
    fireEvent.click(
      getByRole("button", { name: "remoteDesktop.toolbar.ctrlAltDel" }),
    );
    expect(sendKey.mock.calls.map((call) => call[0])).toEqual([
      0xffe3, 0xffe9, 0xffff, 0xffff, 0xffe9, 0xffe3,
    ]);
  });

  it("latches a modifier until the next key, once each", () => {
    const ref = display();
    const sendKey = ref.current!.sendKey as ReturnType<typeof vi.fn>;
    const { getAllByRole, getByRole } = render(
      <GuacamoleToolbar
        displayRef={ref}
        protocol="rdp"
        metaKeyFamily="win"
        settings={KEYS_ON_BAR}
      />,
    );
    const ctrl = getAllByRole("button", {
      name: "remoteDesktop.toolbar.stickyInactive",
    })[0];
    fireEvent.click(ctrl);
    expect(sendKey.mock.calls).toEqual([[0xffe3, true]]);
    expect(ctrl.getAttribute("aria-pressed")).toBe("true");

    sendKey.mockClear();
    fireEvent.click(getByRole("button", { name: "remoteDesktop.toolbar.esc" }));
    expect(sendKey.mock.calls).toEqual([
      [0xff1b, true],
      [0xff1b, false],
      [0xffe3, false],
    ]);
    expect(ctrl.getAttribute("aria-pressed")).toBe("false");
  });

  it.each(["vnc", "rdp"] as const)("has working zoom for %s", (protocol) => {
    const ref = display();
    const { getByRole } = render(
      <GuacamoleToolbar displayRef={ref} protocol={protocol} zoom={1.25} />,
    );
    fireEvent.click(
      getByRole("button", { name: "remoteDesktop.toolbar.zoomOut" }),
    );
    fireEvent.click(
      getByRole("button", { name: "remoteDesktop.toolbar.zoomIn" }),
    );
    fireEvent.click(
      getByRole("button", { name: "remoteDesktop.toolbar.resetZoomFrom" }),
    );
    expect(ref.current!.zoomOut).toHaveBeenCalledOnce();
    expect(ref.current!.zoomIn).toHaveBeenCalledOnce();
    expect(ref.current!.resetZoom).toHaveBeenCalledOnce();
  });

  it("labels the VNC system key Super", () => {
    const { getByRole, queryByRole } = render(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="vnc"
        metaKeyFamily="super"
      />,
    );
    expect(
      getByRole("button", { name: "remoteDesktop.toolbar.superL" }).textContent,
    ).toBe("Super+L");
    expect(
      queryByRole("button", { name: "remoteDesktop.toolbar.winL" }),
    ).toBeNull();
  });

  it("leaves desktop keys out of Telnet", () => {
    const { queryByRole, getByRole } = render(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="telnet"
        settings={KEYS_ON_BAR}
      />,
    );
    expect(
      queryByRole("button", { name: "remoteDesktop.toolbar.ctrlAltDel" }),
    ).toBeNull();
    expect(
      getByRole("button", { name: "remoteDesktop.toolbar.tab" }),
    ).toBeTruthy();
  });

  it("follows the host's position, order and hidden buttons", () => {
    const { getByRole, queryByRole } = render(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="rdp"
        settings={{
          ...DEFAULT_TOOLBAR_SETTINGS,
          position: "bottom",
          buttons: { order: ["tab", "esc"], hidden: ["zoom"] },
        }}
      />,
    );
    const toolbar = getByRole("toolbar");
    expect(toolbar.getAttribute("data-position")).toBe("bottom");
    expect(
      queryByRole("button", { name: "remoteDesktop.toolbar.zoomIn" }),
    ).toBeNull();
    const names = Array.from(
      toolbar.querySelectorAll("[data-toolbar-buttons] > span > button"),
    ).map((button) => button.getAttribute("aria-label"));
    expect(names.slice(0, 2)).toEqual([
      "remoteDesktop.toolbar.tab",
      "remoteDesktop.toolbar.esc",
    ]);
  });

  it("shows the file browser button only with a drive", () => {
    const onToggle = vi.fn();
    const { getByRole, rerender, queryByRole } = render(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="rdp"
        onToggleFileBrowser={onToggle}
      />,
    );
    expect(
      queryByRole("button", { name: "remoteDesktop.toolbar.items.files" }),
    ).toBeNull();
    rerender(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="rdp"
        hasFilesystem
        onToggleFileBrowser={onToggle}
      />,
    );
    fireEvent.click(
      getByRole("button", { name: "remoteDesktop.toolbar.items.files" }),
    );
    expect(onToggle).toHaveBeenCalledOnce();
  });
});

describe("GuacamoleToolbar session controls", () => {
  it("toggles full screen and names the way back", () => {
    const toggle = vi.fn();
    const { getByRole, rerender } = render(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="rdp"
        onToggleFullscreen={toggle}
      />,
    );
    fireEvent.click(
      getByRole("button", { name: "remoteDesktop.toolbar.fullScreen" }),
    );
    expect(toggle).toHaveBeenCalledOnce();
    rerender(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="rdp"
        fullscreen
        onToggleFullscreen={toggle}
      />,
    );
    expect(
      getByRole("button", { name: "remoteDesktop.toolbar.exitFullScreen" }),
    ).toBeTruthy();
  });

  it("offers picture and sound only where they apply", () => {
    const change = vi.fn();
    const choices = { quality: "auto", sound: true } as const;
    const rdp = render(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="rdp"
        choices={choices}
        onChoicesChange={change}
      />,
    );
    expect(
      rdp.queryByRole("button", { name: "remoteDesktop.toolbar.display" }),
    ).not.toBeNull();
    rdp.unmount();
    const telnet = render(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="telnet"
        choices={choices}
        onChoicesChange={change}
      />,
    );
    expect(
      telnet.queryByRole("button", { name: "remoteDesktop.toolbar.display" }),
    ).toBeNull();
  });

  it("keeps key buttons in the Keys menu by default", () => {
    const { getByRole, queryByRole } = render(
      <GuacamoleToolbar displayRef={display()} protocol="rdp" />,
    );
    expect(
      getByRole("button", { name: "remoteDesktop.toolbar.items.keys" }),
    ).toBeTruthy();
    expect(
      queryByRole("button", { name: "remoteDesktop.toolbar.esc" }),
    ).toBeNull();
  });
});

describe("GuacamoleToolbar on a Mac", () => {
  it("swaps Ctrl+Alt+Del and Win+L for the Apple controls on ARD", () => {
    const { queryByRole } = render(
      <GuacamoleToolbar displayRef={display()} protocol="ard" />,
    );
    for (const name of ["forceQuit", "macLock", "spotlight"]) {
      expect(
        queryByRole("button", { name: `remoteDesktop.toolbar.items.${name}` }),
      ).not.toBeNull();
    }
    expect(
      queryByRole("button", { name: "remoteDesktop.toolbar.ctrlAltDel" }),
    ).toBeNull();
    expect(
      queryByRole("button", { name: "remoteDesktop.toolbar.cmdL" }),
    ).toBeNull();
  });

  it("keeps the Apple controls off RDP and VNC", () => {
    for (const protocol of ["rdp", "vnc"] as const) {
      const { queryByRole, unmount } = render(
        <GuacamoleToolbar displayRef={display()} protocol={protocol} />,
      );
      for (const name of ["forceQuit", "macLock", "spotlight"]) {
        expect(
          queryByRole("button", {
            name: `remoteDesktop.toolbar.items.${name}`,
          }),
        ).toBeNull();
      }
      expect(
        queryByRole("button", { name: "remoteDesktop.toolbar.ctrlAltDel" }),
      ).not.toBeNull();
      unmount();
    }
  });

  it("sends the Mac shortcuts", () => {
    const ref = display();
    const sendKey = ref.current!.sendKey as ReturnType<typeof vi.fn>;
    const { getByRole } = render(
      <GuacamoleToolbar displayRef={ref} protocol="ard" />,
    );
    const press = (name: string) => {
      sendKey.mockClear();
      fireEvent.click(
        getByRole("button", { name: `remoteDesktop.toolbar.items.${name}` }),
      );
      return sendKey.mock.calls.map((call) => [call[0], call[1]]);
    };

    // Cmd+Option+Esc: pressed in order, released in reverse.
    expect(press("forceQuit")).toEqual([
      [0xffeb, true],
      [0xffe9, true],
      [0xff1b, true],
      [0xff1b, false],
      [0xffe9, false],
      [0xffeb, false],
    ]);
    expect(press("macLock").map((call) => call[0])).toEqual([
      0xffe3, 0xffeb, 0x0071, 0x0071, 0xffeb, 0xffe3,
    ]);
    expect(press("spotlight").map((call) => call[0])).toEqual([
      0xffeb, 0x0020, 0x0020, 0xffeb,
    ]);
  });

  it("calls Alt Option on ARD only", () => {
    const ard = render(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="ard"
        settings={KEYS_ON_BAR}
      />,
    );
    expect(
      ard.queryAllByText("remoteDesktop.toolbar.option").length,
    ).toBeGreaterThan(0);
    expect(ard.queryAllByText("remoteDesktop.toolbar.alt")).toHaveLength(0);
    ard.unmount();

    const vnc = render(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="vnc"
        settings={KEYS_ON_BAR}
      />,
    );
    expect(
      vnc.queryAllByText("remoteDesktop.toolbar.alt").length,
    ).toBeGreaterThan(0);
    expect(vnc.queryAllByText("remoteDesktop.toolbar.option")).toHaveLength(0);
  });

  it("shows the soft keyboard button only on a touch session", () => {
    const ref = display();
    const { getByRole, rerender, queryByRole } = render(
      <GuacamoleToolbar displayRef={ref} protocol="vnc" />,
    );
    expect(
      queryByRole("button", { name: "remoteDesktop.toolbar.showKeyboard" }),
    ).toBeNull();

    rerender(
      <GuacamoleToolbar
        displayRef={ref}
        protocol="vnc"
        touchMode="touchscreen"
      />,
    );
    const button = getByRole("button", {
      name: "remoteDesktop.toolbar.showKeyboard",
    });
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(ref.current!.openSoftKeyboard).toHaveBeenCalledOnce();
  });

  it("opens the soft keyboard for touch RDP as well", () => {
    const ref = display();
    const { getByRole } = render(
      <GuacamoleToolbar displayRef={ref} protocol="rdp" touchMode="touchpad" />,
    );
    getByRole("button", { name: "remoteDesktop.toolbar.showKeyboard" }).click();
    expect(ref.current!.openSoftKeyboard).toHaveBeenCalledOnce();
  });

  it("ends the session from the Disconnect button", () => {
    const onDisconnect = vi.fn();
    const { getByRole } = render(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="rdp"
        onDisconnect={onDisconnect}
      />,
    );
    fireEvent.click(
      getByRole("button", { name: "remoteDesktop.toolbar.disconnect" }),
    );
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });

  it("floats as a small box in full screen and joins zoom into one group", () => {
    const { getByRole } = render(
      <GuacamoleToolbar
        displayRef={display()}
        protocol="rdp"
        floating
        fullscreen
        onToggleFullscreen={() => {}}
      />,
    );
    const toolbar = getByRole("toolbar");
    expect(toolbar.getAttribute("data-position")).toBe("floating");
    expect(toolbar.getAttribute("data-area")).toBe("float");
    const zoom = getByRole("group", {
      name: "remoteDesktop.toolbar.items.zoom",
    });
    expect(zoom.getAttribute("data-slot")).toBe("button-group");
    expect(zoom.querySelectorAll("button")).toHaveLength(3);
  });

  it("lists the monitors of a RustDesk device with more than one", async () => {
    const ref = display();
    const monitor = (index: number) => ({
      index,
      name: "",
      width: 1920,
      height: 1080,
    });
    const one = render(
      <GuacamoleToolbar
        displayRef={ref}
        protocol="rustdesk"
        displays={{ current: 0, list: [monitor(0)] }}
      />,
    );
    const name = "remoteDesktop.toolbar.items.monitors";
    expect(one.queryByRole("button", { name })).toBeNull();
    one.rerender(
      <GuacamoleToolbar
        displayRef={ref}
        protocol="rustdesk"
        displays={{ current: 0, list: [monitor(0), monitor(1)] }}
      />,
    );
    fireEvent.keyDown(one.getByRole("button", { name }), { key: "Enter" });
    const items = await one.findAllByRole("menuitemcheckbox");
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
    ]);
    fireEvent.click(items[1]);
    expect(ref.current.selectDisplay).toHaveBeenCalledWith(1);
    expect(one.queryAllByRole("menuitemcheckbox")).toHaveLength(0);
  });

  it("leaves out what RustDesk does not have", () => {
    const { queryByRole } = render(
      <GuacamoleToolbar displayRef={display()} protocol="rustdesk" />,
    );
    for (const item of ["record", "logoff", "files", "spotlight"]) {
      expect(
        queryByRole("button", { name: `remoteDesktop.toolbar.items.${item}` }),
      ).toBeNull();
    }
    expect(
      queryByRole("button", { name: "remoteDesktop.toolbar.items.paste" }),
    ).not.toBeNull();
  });
});
