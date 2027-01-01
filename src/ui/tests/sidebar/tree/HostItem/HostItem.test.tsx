import { registerHostProtocol } from "@/registry/host-protocols";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Host } from "@/types/ui-types";
import { registerHostAction } from "@/registry/host-contributions";
import { LOCAL_ADAPTIVE_PREFERENCES_KEY } from "@/lib/local-adaptive-preferences";

const {
  markTabSurfaceUsedMock,
  preloadTabSurfaceMock,
  hostBadgesMock,
  uiPrefsMock,
  invokeActionMock,
  hostStatusMock,
} = vi.hoisted(() => ({
  hostStatusMock: vi.fn<() => string | null>(() => null),
  uiPrefsMock: vi.fn<() => Record<string, unknown>>(() => ({})),
  invokeActionMock: vi.fn<(...args: unknown[]) => Promise<unknown>>(
    async () => undefined,
  ),
  markTabSurfaceUsedMock: vi.fn(),
  preloadTabSurfaceMock: vi.fn(),
  hostBadgesMock: vi.fn<
    () => ReturnType<
      typeof import("@/registry/host-contributions").useHostBadges
    >
  >(() => []),
}));

vi.mock("@/shell/tabUtils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  markTabSurfaceUsed: markTabSurfaceUsedMock,
  preloadTabSurface: preloadTabSurfaceMock,
}));
vi.mock("@/registry/host-contributions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHostBadges: hostBadgesMock,
}));
vi.mock("@/lib/server-status", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHostStatus: () => hostStatusMock(),
  useServerStatus: () => ({
    getStatus: () => "online",
    initialLoadComplete: true,
  }),
  useServerStatusMeta: () => ({ initialLoadComplete: true }),
}));
vi.mock("@/hooks/use-status-color-scheme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useStatusColorScheme: () => "accent",
  getStatusClasses: () => "",
}));
vi.mock("@/api/credentials-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/credentials-api")>()),
  getHostPassword: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({ t: (key: string) => key }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});
vi.mock("@/app-api", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({ t: (key: string) => key }),
      usePluginUiPreferences: () => ({ values: uiPrefsMock(), set: () => {} }),
      invokeAction: invokeActionMock,
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});

import { setCarefulHosts } from "@/lib/careful-hosts";
import { HostItem } from "@/sidebar/tree/HostItem/HostItem";
import { formatHostAddress } from "@/sidebar/tree/HostItem/host-row-format";
import { setHostRows } from "@/sidebar/tree/host-bar-actions";
import { defaultHostRowFields } from "@/types/host-sidebar-preferences";
import {
  HostRowFrameContext,
  type HostRowFrame,
} from "@/shell/frame/host-row-frame";
import { createShellStore } from "@/shell/controller/shell-store";

const baseHost: Host = {
  id: "1",
  name: "web-01",
  username: "root",
  ip: "10.0.0.5",
  port: 22,
  folder: "",
  online: true,
  cpu: 42,
  ram: 60,
  lastAccess: "",
  tags: ["prod", "web"],
  authType: "password",
  hasPassword: true,
  pin: true,
  enableSsh: true,
  enableTerminal: true,
  enableCommandHistory: true,
  enableTunnel: true,
  enableFileManager: true,
  enableRdp: true,
  enableVnc: true,
  enableTelnet: true,
} as unknown as Host;

const noop = () => {};

function renderHostItem(
  density: "comfortable" | "compact",
  opts: { menuOpen?: boolean } = {},
) {
  return render(
    <HostItem
      host={baseHost}
      onOpenTab={noop}
      onEditHost={noop}
      onShareHost={noop}
      onDelete={noop}
      onDuplicate={noop}
      density={density}
      isMenuOpen={opts.menuOpen ?? false}
    />,
  );
}

afterEach(() => {
  cleanup();
  markTabSurfaceUsedMock.mockClear();
  preloadTabSurfaceMock.mockClear();
  hostBadgesMock.mockReset().mockReturnValue([]);
  hostStatusMock.mockReset().mockReturnValue(null);
  uiPrefsMock.mockReset().mockReturnValue({});
  invokeActionMock.mockReset().mockResolvedValue(undefined);
  localStorage.removeItem(LOCAL_ADAPTIVE_PREFERENCES_KEY);
  setHostRows({});
});

describe("HostItem density parity", () => {
  it.each(["comfortable", "compact"] as const)(
    "shows the careful mark with an icon and a word in %s density",
    (density) => {
      const { container } = renderHostItem(density);
      expect(container.querySelector("[data-careful]")).toBeNull();
      act(() => setCarefulHosts([{ id: 1, name: "web-01", careful: true }]));
      const mark = container.querySelector("[data-careful]")!;
      expect(mark.textContent).not.toBe("");
      expect(mark.querySelector("svg")).toBeTruthy();
      act(() => setCarefulHosts([]));
    },
  );

  it.each(["comfortable", "compact"] as const)(
    "exposes the pin indicator in %s density",
    (density) => {
      renderHostItem(density);
      expect(document.querySelector(".octicon-pin")).toBeTruthy();
    },
  );

  it.each(["comfortable", "compact"] as const)(
    "hides an empty Copy Link submenu in %s density",
    async (density) => {
      renderHostItem(density, { menuOpen: true });
      expect(await screen.findByText("hosts.copyAddress")).toBeTruthy();
      // No plugin offers a link to copy here, so the submenu is left out.
      expect(screen.queryByText("hosts.copyLink")).toBeNull();
    },
  );

  it("opens the complete host menu on right click", async () => {
    function Harness() {
      const [menuOpen, setMenuOpen] = useState(false);
      return (
        <HostItem
          host={baseHost}
          onOpenTab={noop}
          onEditHost={noop}
          onShareHost={noop}
          onDelete={noop}
          onDuplicate={noop}
          isMenuOpen={menuOpen}
          onMenuOpenChange={setMenuOpen}
        />
      );
    }
    render(<Harness />);

    const hostRow = screen.getByText("web-01").closest(".cursor-pointer");
    expect(hostRow).toBeTruthy();
    fireEvent.contextMenu(hostRow!, { clientX: 120, clientY: 80 });

    expect(await screen.findByText("hostTools.more")).toBeTruthy();
    expect(screen.getAllByText("hosts.editHostAction").length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByText("hosts.shareHost").length).toBeGreaterThan(0);
  });

  it.each(["comfortable", "compact"] as const)(
    "exposes edit, share, and more-options actions in %s density",
    (density) => {
      renderHostItem(density);
      expect(screen.getByTitle("hosts.editHostAction")).toBeTruthy();
      expect(screen.getByTitle("hosts.shareHost")).toBeTruthy();
      expect(screen.getByTitle("hosts.moreOptions")).toBeTruthy();
    },
  );

  it("keeps actions without a tab in the host page only menu", async () => {
    uiPrefsMock.mockReturnValue({ hostTools: "only" });
    const icon = (() => null) as never;
    const removePage = registerHostAction({
      id: "fixture.page",
      when: () => true,
      titleKey: "fixture.page",
      icon,
      kind: "open",
      tabType: "host",
    });
    const removeWake = registerHostAction({
      id: "fixture.wake",
      when: () => true,
      titleKey: "fixture.wake",
      icon,
      kind: "open",
      run: noop,
    });
    try {
      renderHostItem("comfortable", { menuOpen: true });
      expect(
        await within(screen.getByRole("menu")).findByText("fixture.wake"),
      ).toBeTruthy();
      expect(
        within(screen.getByRole("menu")).queryByText("fixture.page"),
      ).toBeNull();
    } finally {
      removePage();
      removeWake();
    }
  });

  it("puts three ways to open the host on top and the rest under More tools", async () => {
    const Icon = (() => null) as never;
    const disposers = ["one", "two", "three", "four", "five"].map((id, i) =>
      registerHostAction({
        id,
        titleKey: `fixture.${id}`,
        icon: Icon,
        kind: "connect",
        tabType: id,
        order: i + 1,
        when: () => true,
      }),
    );
    try {
      renderHostItem("comfortable", { menuOpen: true });
      const menu = screen.getByRole("menu");
      await within(menu).findByText("hosts.copyAddress");
      const top = within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent);
      expect(top.filter((text) => text?.startsWith("fixture."))).toHaveLength(
        3,
      );
      expect(within(menu).getByText("hostTools.moreTools")).toBeTruthy();
      expect(within(menu).queryByText("fixture.five")).toBeNull();
    } finally {
      disposers.forEach((dispose) => dispose());
    }
  });

  it("opening a submenu of the host menu does not open the host", async () => {
    const Icon = (() => null) as never;
    const disposers = ["one", "two", "three", "four"].map((id) =>
      registerHostAction({
        id,
        titleKey: `fixture.${id}`,
        icon: Icon,
        kind: "connect",
        tabType: id,
        when: () => true,
      }),
    );
    const onOpenTab = vi.fn();
    try {
      render(
        <HostItem
          host={baseHost}
          onOpenTab={onOpenTab}
          onDelete={noop}
          onDuplicate={noop}
          isMenuOpen
        />,
      );
      const more = await within(screen.getByRole("menu")).findByText(
        "hostTools.moreTools",
      );
      fireEvent.click(more);
      fireEvent.doubleClick(more);
      expect(onOpenTab).not.toHaveBeenCalled();
    } finally {
      disposers.forEach((dispose) => dispose());
    }
  });

  it.each(["comfortable", "compact"] as const)(
    "exposes plugin connect actions as quick-launch buttons in %s density",
    (density) => {
      const Icon = (() => null) as never;
      const disposers = ["desk", "screen"].map((id) =>
        registerHostAction({
          id,
          titleKey: `fixture.${id}`,
          icon: Icon,
          kind: "connect",
          tabType: id,
          when: () => true,
        }),
      );
      try {
        renderHostItem(density);
        expect(screen.getByTitle("fixture.desk")).toBeTruthy();
        expect(screen.getByTitle("fixture.screen")).toBeTruthy();
      } finally {
        disposers.forEach((dispose) => dispose());
      }
    },
  );

  it.each(["comfortable", "compact"] as const)(
    "exposes the copy-password action in %s density",
    (density) => {
      renderHostItem(density);
      expect(screen.getByTitle("nav.copyPassword")).toBeTruthy();
    },
  );

  it.each(["hover", "click", "always", "actionsOnly"] as const)(
    "keeps the compact host address visible with %s actions",
    (trayTrigger) => {
      const props = {
        host: baseHost,
        onOpenTab: noop,
        onDelete: noop,
        onDuplicate: noop,
        density: "compact" as const,
        trayTrigger,
      };
      const { rerender } = render(<HostItem {...props} />);
      expect(screen.getByText(baseHost.ip).classList.contains("hidden")).toBe(
        false,
      );
      rerender(<HostItem {...props} isHovered />);
      expect(screen.getByText(baseHost.ip).classList.contains("hidden")).toBe(
        false,
      );
      rerender(<HostItem {...props} isTrayOpen selectionMode />);
      expect(screen.getAllByText(baseHost.ip)).toHaveLength(1);
    },
  );

  it("shows tags in both densities when showTags is true", () => {
    renderHostItem("comfortable");
    expect(screen.getByText("prod")).toBeTruthy();
    cleanup();
    renderHostItem("compact");
    expect(screen.getByText("prod")).toBeTruthy();
  });

  it("puts compact tags on the details row", () => {
    renderHostItem("compact");
    const tag = screen.getByText("prod");
    expect(tag.dataset.testid).toBe("host-inline-tag");
    expect(tag.closest("[data-drag-label]")).toBeNull();
    expect(screen.getByTestId("host-details-row").contains(tag)).toBe(true);
  });

  it("keeps the buttons of a compact row's two lines apart on touch", () => {
    renderHostItem("compact");
    const column = screen.getByTestId("host-details-row").parentElement!;
    expect(column.className).toContain("pointer-coarse:gap-2");
  });

  it("hides tags in both densities when showTags is false", () => {
    render(
      <HostItem
        host={baseHost}
        onOpenTab={noop}
        onEditHost={noop}
        onDelete={noop}
        onDuplicate={noop}
        density="comfortable"
        showTags={false}
      />,
    );
    expect(screen.queryByText("prod")).toBeNull();
  });

  it("learns repeated local actions and preloads the preferred host tool", () => {
    const Icon = (() => null) as never;
    const dispose = registerHostAction({
      id: "tmux_monitor",
      titleKey: "Tmux Monitor",
      icon: Icon,
      kind: "open",
      tabType: "tmux_monitor",
      when: () => true,
    });
    try {
      renderHostItem("comfortable");
      const tmuxButton = screen.getByTitle("Tmux Monitor");
      fireEvent.click(tmuxButton);
      fireEvent.click(tmuxButton);
      fireEvent.click(tmuxButton);

      const hostRow = screen.getByText("web-01").closest(".cursor-pointer");
      expect(hostRow).toBeTruthy();
      fireEvent.pointerEnter(hostRow!);

      // No plugin registered a connect action, so only the learned tool preloads.
      expect(preloadTabSurfaceMock).not.toHaveBeenCalledWith("");
      expect(preloadTabSurfaceMock).toHaveBeenCalledWith("tmux_monitor");
    } finally {
      dispose();
    }
  });
});

describe("HostItem compact rows", () => {
  it.each([false, true])(
    "keeps metadata below the name with selection mode %s",
    (selectionMode) => {
      hostBadgesMock.mockReturnValue([
        {
          id: "fixture-badge",
          when: () => true,
          component: () => <span>Plugin badge</span>,
        },
      ]);
      render(
        <HostItem
          host={{
            ...baseHost,
            isShared: true,
            lock: { pluginId: "fixture", pluginName: "Fixture", note: null },
          }}
          onOpenTab={noop}
          onDelete={noop}
          onDuplicate={noop}
          onToggleExpand={noop}
          density="compact"
          trayTrigger="click"
          selectionMode={selectionMode}
          selected={selectionMode}
        />,
      );

      const nameRow = screen
        .getByText(baseHost.name)
        .closest("[data-drag-label]")!;
      const details = screen.getByTestId("host-details-row");
      expect(nameRow.textContent).toBe(baseHost.name);
      expect(nameRow.querySelector(".octicon-pin")).toBeTruthy();
      expect(nameRow.querySelector(".octicon-lock")).toBeTruthy();
      expect(nameRow.contains(screen.getByTitle("hosts.expandSubHosts"))).toBe(
        true,
      );
      expect(!!nameRow.querySelector(".octicon-check")).toBe(selectionMode);
      for (const text of [
        baseHost.ip,
        "prod",
        "Plugin badge",
        "hosts.sharing.sharedBadge",
      ]) {
        const metadata = screen.getByText(text);
        expect(details.contains(metadata)).toBe(true);
        expect(nameRow.contains(metadata)).toBe(false);
      }
      expect(nameRow.querySelectorAll("button")).toHaveLength(1);
      if (selectionMode) {
        expect(screen.queryByTestId("host-inline-actions")).toBeNull();
        expect(screen.queryByTitle("hosts.expandActions")).toBeNull();
      } else {
        expect(
          details.contains(screen.getByTestId("host-inline-actions")),
        ).toBe(true);
        expect(details.contains(screen.getByTitle("hosts.expandActions"))).toBe(
          true,
        );
      }
    },
  );

  it.each(["hover", "click", "always", "actionsOnly"] as const)(
    "preserves compact action visibility in %s mode",
    (trayTrigger) => {
      const props = {
        host: baseHost,
        onOpenTab: noop,
        onEditHost: noop,
        onDelete: noop,
        onDuplicate: noop,
        density: "compact" as const,
        trayTrigger,
      };
      const { rerender } = render(<HostItem {...props} />);
      const actions = () => screen.getByTestId("host-inline-actions");
      const management = () =>
        screen.getByTitle("hosts.editHostAction").parentElement!;
      const expectVisibility = (
        visible: boolean,
        managementVisible: boolean,
      ) => {
        expect(actions().classList.contains("hidden")).toBe(!visible);
        expect(management().classList.contains("hidden")).toBe(
          !managementVisible,
        );
        expect(screen.getByText(baseHost.ip).closest(".hidden")).toBeNull();
      };

      expectVisibility(
        trayTrigger === "always" || trayTrigger === "actionsOnly",
        trayTrigger === "always",
      );
      rerender(<HostItem {...props} isHovered />);
      expectVisibility(
        trayTrigger !== "click",
        trayTrigger === "always" || trayTrigger === "hover",
      );
      rerender(<HostItem {...props} isTrayOpen />);
      expectVisibility(true, true);
      rerender(<HostItem {...props} isMenuOpen />);
      expectVisibility(true, true);
      rerender(<HostItem {...props} selectionMode isTrayOpen isHovered />);
      expect(screen.queryByTestId("host-inline-actions")).toBeNull();
      expect(screen.getByText(baseHost.ip).closest(".hidden")).toBeNull();
    },
  );

  it("toggles second-row actions and runs them without launching the host row", () => {
    const Icon = (() => null) as never;
    const dispose = registerHostAction({
      id: "compact-terminal",
      titleKey: "fixture.compactTerminal",
      icon: Icon,
      kind: "connect",
      tabType: "terminal",
      when: () => true,
    });
    const onOpenTab = vi.fn();
    const onEditHost = vi.fn();
    try {
      function Harness() {
        const [isTrayOpen, setTrayOpen] = useState(false);
        return (
          <HostItem
            host={baseHost}
            onOpenTab={onOpenTab}
            onEditHost={onEditHost}
            onDelete={noop}
            onDuplicate={noop}
            density="compact"
            trayTrigger="click"
            isTrayOpen={isTrayOpen}
            onTrayOpenChange={setTrayOpen}
          />
        );
      }
      render(<Harness />);
      const toggle = screen.getByRole("button", {
        name: "hosts.expandActions",
        expanded: false,
      });
      expect(toggle.getAttribute("type")).toBe("button");
      fireEvent.click(toggle);
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      expect(onOpenTab).not.toHaveBeenCalled();
      expect(
        screen.getByTestId("host-inline-actions").classList.contains("hidden"),
      ).toBe(false);
      fireEvent.click(screen.getByTitle("hosts.editHostAction"));
      expect(onEditHost).toHaveBeenCalledOnce();
      expect(onOpenTab).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTitle("fixture.compactTerminal"));
      expect(onOpenTab).toHaveBeenCalledExactlyOnceWith("terminal", {
        forceNewTab: true,
      });
      fireEvent.click(screen.getByTitle("hosts.collapseActions"));
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(
        screen.getByTestId("host-inline-actions").classList.contains("hidden"),
      ).toBe(true);
      expect(onOpenTab).toHaveBeenCalledOnce();
    } finally {
      act(() => dispose());
    }
  });

  it("shows the full compact name, address, tags and status in the name tooltip", async () => {
    const host = {
      ...baseHost,
      tags: ["prod", "web", "all-tags-still-accessible"],
    };
    render(
      <HostItem
        host={host}
        onOpenTab={noop}
        onDelete={noop}
        onDuplicate={noop}
        density="compact"
        showTags={false}
        rowFields={{
          ...defaultHostRowFields(),
          showAddress: false,
          showUsername: false,
          showPort: false,
        }}
      />,
    );
    expect(screen.queryByText("prod")).toBeNull();
    const accessibleDetails = screen.getByText(
      "root@10.0.0.5:22, prod, web, all-tags-still-accessible",
    );
    expect(accessibleDetails.classList.contains("sr-only")).toBe(true);
    // Nothing else to show, so the row stays on one line.
    expect(screen.queryByTestId("host-details-row")).toBeNull();
    expect(
      screen
        .getByText(host.name)
        .closest("[data-drag-label]")!
        .contains(screen.getByTestId("host-inline-actions")),
    ).toBe(true);
    await userEvent.hover(screen.getByText(host.name));
    const tooltip = await screen.findByRole("tooltip");
    for (const text of [
      host.name,
      "root@10.0.0.5:22",
      ...host.tags,
      "SSH: hosts.status.offline",
    ]) {
      expect(tooltip.textContent).toContain(text);
    }
  });

  it("keeps the comfortable name tooltip limited to status", async () => {
    renderHostItem("comfortable");
    await userEvent.hover(screen.getByText(baseHost.name));
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toBe("SSH: hosts.status.offline");
    expect(tooltip.textContent).not.toContain(baseHost.ip);
  });
});

describe("HostItem click behavior", () => {
  function setup(
    hostClickBehavior:
      "newTab" | "focusExisting" | "focusExistingDoubleClickNew",
  ) {
    const Icon = (() => null) as never;
    const dispose = registerHostAction({
      id: "terminal_test",
      titleKey: "Terminal",
      icon: Icon,
      kind: "connect",
      tabType: "terminal",
      when: () => true,
    });
    const onOpenTab = vi.fn();
    render(
      <HostItem
        host={baseHost}
        onOpenTab={onOpenTab}
        onDelete={noop}
        onDuplicate={noop}
        hostClickBehavior={hostClickBehavior}
      />,
    );
    const row = screen.getByText("web-01").closest(".cursor-pointer")!;
    return { onOpenTab, row, dispose };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("always opens a new tab by default", () => {
    const { onOpenTab, row, dispose } = setup("newTab");
    try {
      fireEvent.click(row);
      expect(onOpenTab).toHaveBeenCalledWith("terminal", { forceNewTab: true });
    } finally {
      dispose();
    }
  });

  it("opens the overview of a host that has no way to connect", () => {
    const { onOpenTab, row, dispose } = setup("newTab");
    act(() => dispose());
    fireEvent.click(row);
    expect(onOpenTab).toHaveBeenCalledWith("host-overview", {
      forceNewTab: true,
    });
  });

  it("switches to the open tab when set to focus existing", () => {
    const { onOpenTab, row, dispose } = setup("focusExisting");
    try {
      fireEvent.click(row);
      expect(onOpenTab).toHaveBeenCalledWith("terminal", {
        forceNewTab: false,
      });
      fireEvent.click(row, { ctrlKey: true });
      expect(onOpenTab).toHaveBeenLastCalledWith("terminal", {
        forceNewTab: true,
      });
    } finally {
      dispose();
    }
  });

  it("switches on a single click and opens a new tab on a double click", () => {
    vi.useFakeTimers();
    const { onOpenTab, row, dispose } = setup("focusExistingDoubleClickNew");
    try {
      fireEvent.click(row, { detail: 1 });
      expect(onOpenTab).not.toHaveBeenCalled();
      act(() => {
        vi.runAllTimers();
      });
      expect(onOpenTab).toHaveBeenCalledTimes(1);
      expect(onOpenTab).toHaveBeenCalledWith("terminal", {
        forceNewTab: false,
      });

      onOpenTab.mockClear();
      fireEvent.click(row, { detail: 1 });
      fireEvent.click(row, { detail: 2 });
      fireEvent.doubleClick(row);
      act(() => {
        vi.runAllTimers();
      });
      expect(onOpenTab).toHaveBeenCalledTimes(1);
      expect(onOpenTab).toHaveBeenCalledWith("terminal", { forceNewTab: true });
    } finally {
      dispose();
    }
  });
});

describe("HostItem row fields", () => {
  function renderWith(
    fields: Partial<ReturnType<typeof defaultHostRowFields>>,
  ) {
    return render(
      <HostItem
        host={baseHost}
        onOpenTab={noop}
        onEditHost={noop}
        onDelete={noop}
        onDuplicate={noop}
        density="comfortable"
        rowFields={{ ...defaultHostRowFields(), ...fields }}
      />,
    );
  }

  it("shows user@address by default", () => {
    renderWith({});
    expect(screen.getByText("root@10.0.0.5")).toBeTruthy();
  });

  it("hides the address when turned off", () => {
    renderWith({ showAddress: false });
    expect(screen.queryByText(/10\.0\.0\.5/)).toBeNull();
  });

  it("hides the pin icon when turned off", () => {
    renderWith({ showPinIcon: false });
    expect(document.querySelector(".octicon-pin")).toBeNull();
  });

  it("formats the address from the chosen parts", () => {
    expect(
      formatHostAddress(baseHost, { showUsername: false, showPort: true }),
    ).toBe("10.0.0.5:22");
    expect(
      formatHostAddress(baseHost, { showUsername: true, showPort: false }),
    ).toBe("root@10.0.0.5");
  });
});

it("uses the enabled protocol username for non-SSH hosts", () => {
  const dispose = registerHostProtocol({
    id: "rdp",
    pluginId: "remote-desktop",
    settingKey: "enableRdp",
    defaultPort: 3389,
    titleKey: "rdp",
    icon: () => null,
  });
  try {
    const host: Host = {
      ...baseHost,
      enableSsh: false,
      pluginSettings: { "remote-desktop": { enableRdp: true } },
      protocolAuth: {
        rdp: {
          authType: "credential",
          credentialId: 6,
          username: "Administrator",
          fields: {},
        },
      },
    };
    const fields = { showUsername: true, showPort: false };
    expect(formatHostAddress(host, fields)).toBe("Administrator@10.0.0.5");
    expect(formatHostAddress({ ...host, enableSsh: true }, fields)).toBe(
      "root@10.0.0.5",
    );
    expect(formatHostAddress({ ...host, protocolAuth: {} }, fields)).toBe(
      "10.0.0.5",
    );
    expect(formatHostAddress(host, { ...fields, showUsername: false })).toBe(
      "10.0.0.5",
    );
  } finally {
    dispose();
  }
});

describe("HostItem host page tools", () => {
  const Icon = (() => null) as never;
  function withTools(run: () => Promise<void> | void) {
    const disposers = [
      registerHostAction({
        id: "host-page",
        titleKey: "fixture.hostPage",
        icon: Icon,
        kind: "open",
        tabType: "host",
        when: () => true,
      }),
      registerHostAction({
        id: "docker",
        titleKey: "fixture.docker",
        icon: Icon,
        kind: "open",
        tabType: "docker",
        when: () => true,
      }),
    ];
    return Promise.resolve(run()).finally(() =>
      disposers.forEach((dispose) => dispose()),
    );
  }

  function renderRow(onOpenTab: (...args: unknown[]) => void) {
    render(
      <HostItem
        host={baseHost}
        onOpenTab={onOpenTab}
        onDelete={noop}
        onDuplicate={noop}
      />,
    );
  }

  it("keeps tool buttons and opens them in their own tab by default", () =>
    withTools(() => {
      const onOpenTab = vi.fn();
      renderRow(onOpenTab);
      fireEvent.click(screen.getByTitle("fixture.docker"));
      expect(onOpenTab).toHaveBeenCalledWith("docker", expect.anything());
      expect(invokeActionMock).not.toHaveBeenCalled();
    }));

  it("opens tools inside the host page when chosen", () =>
    withTools(async () => {
      uiPrefsMock.mockReturnValue({ hostTools: "page" });
      invokeActionMock.mockResolvedValue(true);
      const onOpenTab = vi.fn();
      renderRow(onOpenTab);
      fireEvent.click(screen.getByTitle("fixture.docker"));
      await act(async () => {});
      expect(invokeActionMock).toHaveBeenCalledWith(
        "host-page.open",
        baseHost,
        "docker",
      );
      expect(onOpenTab).not.toHaveBeenCalled();
    }));

  it("drops row buttons and opens the host page on click in host page only mode", () =>
    withTools(async () => {
      uiPrefsMock.mockReturnValue({ hostTools: "only" });
      invokeActionMock.mockResolvedValue(true);
      const onOpenTab = vi.fn();
      renderRow(onOpenTab);
      expect(screen.queryByTitle("fixture.docker")).toBeNull();
      expect(screen.queryByTitle("fixture.hostPage")).toBeNull();
      fireEvent.click(screen.getByText("web-01"));
      await act(async () => {});
      expect(invokeActionMock).toHaveBeenCalledWith(
        "host-page.open",
        baseHost,
        "overview",
      );
      expect(onOpenTab).not.toHaveBeenCalled();
    }));

  it("runs the default click pick", () =>
    withTools(() => {
      uiPrefsMock.mockReturnValue({ clickAction: "docker" });
      const onOpenTab = vi.fn();
      renderRow(onOpenTab);
      fireEvent.click(screen.getByText("web-01"));
      expect(onOpenTab).toHaveBeenCalledWith("docker", expect.anything());
    }));

  it("lets one host's click pick beat the default", () =>
    withTools(() => {
      uiPrefsMock.mockReturnValue({ clickAction: "docker" });
      setHostRows({ "1": { click: "host-page" } });
      const onOpenTab = vi.fn();
      renderRow(onOpenTab);
      fireEvent.click(screen.getByText("web-01"));
      expect(onOpenTab).toHaveBeenCalledWith("host", expect.anything());
    }));

  it("hides a row button on one host only", () =>
    withTools(() => {
      setHostRows({ "1": { bar: { docker: false } } });
      renderRow(vi.fn());
      expect(screen.queryByTitle("fixture.docker")).toBeNull();
      expect(screen.getByTitle("fixture.hostPage")).toBeTruthy();
    }));

  it("ignores host page only mode when no plugin offers a host page", () => {
    uiPrefsMock.mockReturnValue({ hostTools: "only" });
    const Icon = (() => null) as never;
    const dispose = registerHostAction({
      id: "docker",
      titleKey: "fixture.docker",
      icon: Icon,
      kind: "open",
      tabType: "docker",
      when: () => true,
    });
    try {
      renderRow(vi.fn());
      expect(screen.getByTitle("fixture.docker")).toBeTruthy();
    } finally {
      dispose();
    }
  });

  it("falls back to a tab when no host page answers", () =>
    withTools(async () => {
      uiPrefsMock.mockReturnValue({ hostTools: "page" });
      const onOpenTab = vi.fn();
      renderRow(onOpenTab);
      fireEvent.click(screen.getByTitle("fixture.docker"));
      await act(async () => {});
      expect(onOpenTab).toHaveBeenCalledWith("docker", expect.anything());
    }));
});

describe("HostItem open mark", () => {
  function renderOpen(frame: Partial<HostRowFrame>) {
    const value: HostRowFrame = {
      openCount: () => 1,
      activate: () => true,
      close: noop,
      showClose: false,
      openInTree: true,
      osLogos: true,
      pluginBadges: true,
      menuButton: false,
      ...frame,
    };
    return render(
      <HostRowFrameContext.Provider value={createShellStore(value)}>
        <HostItem
          host={baseHost}
          onOpenTab={noop}
          onEditHost={noop}
          onShareHost={noop}
          onDelete={noop}
          onDuplicate={noop}
          density="compact"
        />
      </HostRowFrameContext.Provider>,
    );
  }

  it("gives an open host's name the accent color instead of a dot", () => {
    renderOpen({});
    const name = screen.getByText("web-01");
    expect(name.getAttribute("data-open")).toBe("true");
    expect(name.className).toContain("text-link");
    expect(screen.queryByTestId("host-open-mark")).toBeNull();
  });

  it("marks the active row and keeps its connection status stripe", () => {
    renderOpen({ frontHostId: baseHost.id, openInTree: false });
    const name = screen.getByText("web-01");
    const row = name.closest("[data-host-id]")!;
    expect(row.getAttribute("aria-current")).toBe("true");
    expect(row.classList.contains("bg-selected")).toBe(true);
    expect(
      row.querySelector(".host-status-stripe")?.classList.contains("invisible"),
    ).toBe(false);
    expect(name.classList.contains("text-link")).toBe(false);
  });

  it("keeps no tool tray and puts the close button at the row end", () => {
    renderOpen({ showClose: true });
    expect(screen.queryByTitle("hosts.expandActions")).toBeNull();
    const close = screen.getByTestId("host-close");
    const end = close.parentElement!;
    expect(end.className).toContain("ms-auto");
    expect(end.parentElement?.lastElementChild).toBe(end);
    expect(screen.queryByTestId("host-menu-button")).toBeNull();
  });

  const middleClick = () => {
    const row = screen.getByText("web-01").closest("[data-host-id]")!;
    fireEvent.mouseDown(row, { button: 1 });
    fireEvent(row, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
  };

  it("closes an open host with a middle click while the tree lists tabs", () => {
    const close = vi.fn();
    renderOpen({ showClose: true, close });
    middleClick();
    expect(close).toHaveBeenCalledExactlyOnceWith(baseHost.id);
  });

  it("leaves closing to the tab bar when it is on", () => {
    const close = vi.fn();
    renderOpen({ showClose: false, close });
    middleClick();
    expect(close).not.toHaveBeenCalled();
  });

  it("keeps a middle click from pasting when it opens another tab", () => {
    renderOpen({ showClose: false });
    const row = screen.getByText("web-01").closest("[data-host-id]")!;
    // False means the default, the Linux paste, was cancelled.
    expect(fireEvent.mouseDown(row, { button: 1 })).toBe(false);
    expect(fireEvent.mouseUp(row, { button: 1 })).toBe(false);
  });

  it("opens the host menu from the menu button at the row end", () => {
    const onMenuOpenChange = vi.fn();
    const value: HostRowFrame = {
      openCount: () => 1,
      activate: () => true,
      close: noop,
      showClose: true,
      openInTree: true,
      osLogos: true,
      pluginBadges: true,
      menuButton: true,
    };
    render(
      <HostRowFrameContext.Provider value={createShellStore(value)}>
        <HostItem
          host={baseHost}
          onOpenTab={noop}
          onEditHost={noop}
          onShareHost={noop}
          onDelete={noop}
          onDuplicate={noop}
          onMenuOpenChange={onMenuOpenChange}
          density="compact"
        />
      </HostRowFrameContext.Provider>,
    );
    const button = screen.getByTestId("host-menu-button");
    expect(button.parentElement?.lastElementChild).toBe(button);
    expect(button.getAttribute("aria-label")).toBe("frame.hostMenu");
    fireEvent.click(button);
    expect(onMenuOpenChange).toHaveBeenCalledWith(true);
  });

  it("hides the menu button when the option is off", () => {
    renderOpen({ menuButton: false, openCount: () => 0 });
    expect(screen.queryByTestId("host-menu-button")).toBeNull();
  });

  it("leaves the name plain when the mark is off or the host is closed", () => {
    hostStatusMock.mockReturnValue("online");
    renderOpen({ openInTree: false });
    expect(screen.getByText("web-01").getAttribute("data-open")).toBeNull();
    cleanup();
    renderOpen({ openCount: () => 0 });
    const name = screen.getByText("web-01");
    expect(name.className).toContain("text-fg");
    expect(name.getAttribute("data-offline")).toBeNull();
  });

  it("fades an offline host and draws no status dot", () => {
    hostStatusMock.mockReturnValue("offline");
    renderOpen({ openCount: () => 0 });
    const name = screen.getByText("web-01");
    expect(name.getAttribute("data-offline")).toBe("true");
    expect(name.className).toContain("text-fg-dim");
    expect(screen.queryByTestId("host-dot")).toBeNull();
  });

  it("keeps an open host green even while its status says offline", () => {
    hostStatusMock.mockReturnValue("offline");
    renderOpen({});
    const name = screen.getByText("web-01");
    expect(name.getAttribute("data-open")).toBe("true");
    expect(name.getAttribute("data-offline")).toBeNull();
  });
});

describe("HostItem menu dialogs", () => {
  it("does not open the host when a dialog from its menu is clicked", async () => {
    const dispose = registerHostAction({
      id: "terminal_test",
      titleKey: "Terminal",
      icon: (() => null) as never,
      kind: "connect",
      tabType: "terminal",
      when: () => true,
    });
    const onOpenTab = vi.fn();
    try {
      render(
        <HostItem
          host={baseHost}
          onOpenTab={onOpenTab}
          onDelete={noop}
          onDuplicate={noop}
          isMenuOpen
        />,
      );
      fireEvent.click(screen.getByText("hostTemplates.save"));
      const dialog = await screen.findByRole("dialog", { hidden: true });
      fireEvent.click(within(dialog).getByRole("textbox", { hidden: true }));
      fireEvent.click(dialog);
      expect(onOpenTab).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });
});
