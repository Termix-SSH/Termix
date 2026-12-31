import { describe, it, expect, vi, afterEach } from "vitest";
import {
  act,
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { FolderSearch, Monitor, Server, Terminal } from "lucide-react";

vi.mock("@/api/credentials-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCredentials: vi.fn(async () => []),
}));
vi.mock("@/api/host-defaults-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveHostDefaults: vi.fn(async () => ({})),
}));
vi.mock("@/hooks/useSshAuthProviders", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSshAuthProviders: () => ({ providers: authMocks.providers }),
}));
vi.mock("@/registry/auth-registry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSshAuthEditors: () => authMocks.editors,
}));
vi.mock("@/registry/plugin-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePluginStore: () => ({ settled: authMocks.settled }),
}));
const authMocks = vi.hoisted(() => ({
  providers: [] as Record<string, unknown>[],
  editors: [] as Record<string, unknown>[],
  settled: true,
  phone: false,
}));
vi.mock("@/hooks/use-mobile", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useIsMobile: () => authMocks.phone,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("react-i18next", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({
        t: (key: string, opts?: Record<string, unknown>) =>
          opts ? `${key}:${JSON.stringify(opts)}` : key,
      }),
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
  const { createContext, useContext } = await import("react");
  // Stands for the feature a component is drawn inside of.
  const Namespace = createContext("");
  const { useExtensions } = await import("@/registry/extension-registry");
  return {
    ...original,
    Namespace,
    useTranslation: () => {
      const namespace = useContext(Namespace);
      return {
        t: (key: string, opts?: Record<string, unknown>) =>
          namespace + (opts ? `${key}:${JSON.stringify(opts)}` : key),
      };
    },
    useExtensions,
  };
});

import * as appApi from "@/app-api";
import { QuickConnectPanel } from "@/sidebar/QuickConnectPanel";
import { registerExtension } from "@/registry/extension-registry";
import { QUICK_CONNECT_POINT } from "@/sidebar/quick-connect-forms";
import { registerHostProtocol } from "@/registry/host-protocols";
import {
  registerHostAction,
  resetHostContributions,
} from "@/registry/host-contributions";

afterEach(() => {
  cleanup();
  authMocks.providers = [];
  authMocks.editors = [];
  authMocks.settled = true;
  authMocks.phone = false;
  vi.useRealTimers();
  resetHostContributions();
});

function registerDefaults() {
  registerHostAction({
    id: "terminal",
    titleKey: "nav.terminal",
    icon: Terminal,
    kind: "connect",
    priority: 100,
    tabType: "terminal",
    when: (host) => !!host.enableSsh,
  });
  registerHostAction({
    id: "files",
    titleKey: "nav.files",
    icon: FolderSearch,
    kind: "open",
    tabType: "files",
    quickConnect: true,
    when: (host) => !!host.enableSsh,
  });
  registerHostAction({
    id: "docker",
    titleKey: "nav.docker",
    icon: Server,
    kind: "open",
    tabType: "docker",
    when: (host) => !!host.enableSsh,
  });
  registerHostAction({
    id: "rdp",
    titleKey: "hosts.tabRdp",
    icon: Monitor,
    kind: "connect",
    priority: 50,
    tabType: "rdp",
    when: () => false,
  });
}

// The panel loads credentials and host defaults on mount; settle them inside
// act so their state updates never land after the test ends.
async function renderPanel(onConnect = vi.fn()) {
  await act(async () => {
    render(<QuickConnectPanel onConnect={onConnect} />);
  });
  return onConnect;
}

const buttonName = (key: string) =>
  `newUi.sidebar.quickConnect.connectToAction:${JSON.stringify({ name: key })}`;

describe("QuickConnectPanel", () => {
  it("offers every usable connect target and opt-in tool", async () => {
    registerDefaults();
    await renderPanel();
    expect(screen.getByText(buttonName("nav.terminal"))).toBeTruthy();
    expect(screen.getByText(buttonName("nav.files"))).toBeTruthy();
    expect(screen.queryByText(buttonName("nav.docker"))).toBeNull();
    expect(screen.queryByText(buttonName("hosts.tabRdp"))).toBeNull();
  });

  it("opens the chosen tab for the typed address", async () => {
    registerDefaults();
    const onConnect = vi.fn();
    await renderPanel(onConnect);
    fireEvent.change(
      screen.getByPlaceholderText("newUi.sidebar.quickConnect.hostPlaceholder"),
      { target: { value: "10.0.0.1" } },
    );
    fireEvent.click(screen.getByText(buttonName("nav.files")));
    await waitFor(() => expect(onConnect).toHaveBeenCalledTimes(1));
    const [host, type] = onConnect.mock.calls[0];
    expect(type).toBe("files");
    expect(host).toMatchObject({ ip: "10.0.0.1", username: "root", port: 22 });
  });

  it("connects with the top target on Enter", async () => {
    registerDefaults();
    const onConnect = vi.fn();
    await renderPanel(onConnect);
    const input = screen.getByPlaceholderText(
      "newUi.sidebar.quickConnect.hostPlaceholder",
    );
    fireEvent.change(input, { target: { value: "example.com" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onConnect).toHaveBeenCalledWith(
      expect.objectContaining({ ip: "example.com" }),
      "terminal",
    );
  });

  it("connects on Enter with a plugin that only answered for the shown host", async () => {
    // A framed plugin answers per host object, so a host built anew on
    // Enter has no answer yet.
    let now = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => (now += 1));
    const answeredFor = new Map<string, unknown>();
    registerHostAction({
      id: "framed-terminal",
      titleKey: "nav.terminal",
      icon: Terminal,
      kind: "connect",
      tabType: "terminal",
      when: (host) => {
        if (!answeredFor.has(host.ip)) answeredFor.set(host.ip, host.id);
        return answeredFor.get(host.ip) === host.id;
      },
    });
    const onConnect = vi.fn();
    await renderPanel(onConnect);
    const input = screen.getByPlaceholderText(
      "newUi.sidebar.quickConnect.hostPlaceholder",
    );
    fireEvent.change(input, { target: { value: "example.com" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onConnect).toHaveBeenCalledWith(
      expect.objectContaining({ ip: "example.com" }),
      "terminal",
    );
    vi.restoreAllMocks();
  });

  it("leaves out the port and user of a protocol that has none", async () => {
    const remove = registerHostProtocol({
      id: "byid",
      pluginId: "by-id",
      settingKey: "enable",
      defaultPort: 21118,
      titleKey: "byid",
      icon: Monitor as never,
      quickConnect: {
        noPort: true,
        noUsername: true,
        addressLabelKey: "byid.address",
        addressHintKey: "byid.hint",
        fields: [{ key: "server", labelKey: "byid.server", advanced: true }],
      },
    });
    registerHostAction({
      id: "byid",
      titleKey: "byid",
      icon: Monitor,
      kind: "connect",
      tabType: "byid",
      when: (host) => !!host.pluginSettings?.["by-id"]?.enable,
    });
    const onConnect = vi.fn();
    await renderPanel(onConnect);
    fireEvent.click(screen.getAllByRole("combobox")[0]);
    fireEvent.click(await screen.findByRole("option", { name: "byid" }));
    expect(
      screen.queryByLabelText("newUi.sidebar.quickConnect.portLabel"),
    ).toBeNull();
    expect(
      screen.queryByLabelText("newUi.sidebar.quickConnect.usernameLabel"),
    ).toBeNull();
    expect(screen.getByText("byid.hint")).toBeTruthy();
    const server = screen.getByLabelText("byid.server");
    expect(server.closest("details")).toBeTruthy();
    fireEvent.change(server, { target: { value: "10.0.0.9" } });
    fireEvent.change(screen.getByLabelText("byid.address"), {
      target: { value: "422251264" },
    });
    fireEvent.click(screen.getByText(buttonName("byid")));
    await waitFor(() => expect(onConnect).toHaveBeenCalledTimes(1));
    expect(onConnect.mock.calls[0][0]).toMatchObject({
      name: "422251264",
      username: "",
      port: 21118,
      quickConnectLogin: { fields: { server: "10.0.0.9" } },
    });
    act(() => remove());
  });

  it("starts with an address typed in Find anything", () => {
    render(
      <QuickConnectPanel
        onConnect={vi.fn()}
        typed={{ ip: "nas.lan", port: 2222, username: "me" }}
      />,
    );
    for (const value of ["nas.lan", "2222", "me"])
      expect(screen.getByDisplayValue(value)).toBeTruthy();
  });

  it("does nothing without an address", async () => {
    registerDefaults();
    const onConnect = vi.fn();
    await renderPanel(onConnect);
    fireEvent.click(screen.getByText(buttonName("nav.terminal")));
    expect(onConnect).not.toHaveBeenCalled();
  });

  it("shows loading while plugins still start", async () => {
    authMocks.settled = false;
    await renderPanel();
    expect(
      screen.getByRole("status", {
        name: "newUi.sidebar.quickConnect.loadingTargets",
      }),
    ).toBeTruthy();
    expect(
      screen.queryByText("newUi.sidebar.quickConnect.noTarget"),
    ).toBeNull();
  });

  it("waits a moment for connect answers before saying none apply", async () => {
    vi.useFakeTimers();
    registerHostAction({
      id: "rdp",
      titleKey: "hosts.tabRdp",
      icon: Monitor,
      kind: "connect",
      tabType: "rdp",
      when: () => false,
    });
    await renderPanel();
    expect(
      screen.getByRole("status", {
        name: "newUi.sidebar.quickConnect.loadingTargets",
      }),
    ).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(4_100);
    });
    expect(
      screen.getByText("newUi.sidebar.quickConnect.noTarget"),
    ).toBeTruthy();
  });

  it("says so when nothing can connect", async () => {
    await renderPanel();
    expect(
      screen.getByText("newUi.sidebar.quickConnect.noTarget"),
    ).toBeTruthy();
  });

  it("lets a plugin auth editor fill the host address", async () => {
    registerDefaults();
    authMocks.providers = [
      {
        type: "password",
        labelKey: "password",
        available: true,
        quickConnect: true,
      },
      {
        type: "tailnet",
        labelKey: "tailnet",
        available: true,
        quickConnect: true,
      },
    ];
    authMocks.editors = [
      {
        id: "tailnet",
        component: ({
          setField,
        }: {
          setField: (k: string, v: unknown) => void;
        }) => (
          <button type="button" onClick={() => setField("ip", "100.64.0.5")}>
            pick device
          </button>
        ),
      },
    ];
    const onConnect = vi.fn();
    await renderPanel(onConnect);
    fireEvent.change(screen.getByDisplayValue("password"), {
      target: { value: "tailnet" },
    });
    fireEvent.click(screen.getByText("pick device"));
    const input = screen.getByPlaceholderText(
      "newUi.sidebar.quickConnect.hostPlaceholder",
    ) as HTMLInputElement;
    expect(input.value).toBe("100.64.0.5");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onConnect).toHaveBeenCalledWith(
      expect.objectContaining({ ip: "100.64.0.5", authType: "tailnet" }),
      "terminal",
    );
  });

  it("hands over to a protocol with its own form, but not on a phone", async () => {
    const undo = registerExtension(QUICK_CONNECT_POINT, {
      id: "serial",
      pluginId: "serial",
      title: () => "Serial",
      icon: Terminal,
      hideOnPhone: true,
      components: {
        form: ({ protocolRow }: { protocolRow: React.ReactNode }) => {
          const { Namespace } = appApi as unknown as {
            Namespace: React.Context<string>;
          };
          return (
            <Namespace.Provider value="serial:">
              {protocolRow}
              <p>serial form</p>
            </Namespace.Provider>
          );
        },
      },
    });
    const protocolList = async () => {
      fireEvent.click(screen.getByRole("combobox", { name: /protocolLabel/ }));
      return (await screen.findAllByRole("option")).map((o) => o.textContent);
    };
    try {
      registerDefaults();
      await renderPanel();
      expect(await protocolList()).toContain("Serial");
      fireEvent.click(screen.getByRole("option", { name: "Serial" }));
      expect(screen.getByText("serial form")).toBeTruthy();
      expect(screen.queryByText("hosts.authentication")).toBeNull();
      // The row keeps the panel's words inside the form's own strings.
      expect(
        screen.getByText("newUi.sidebar.quickConnect.protocolLabel"),
      ).toBeTruthy();
      // And back to a host.
      await protocolList();
      fireEvent.click(
        screen.getByRole("option", {
          name: "newUi.sidebar.quickConnect.sshProtocol",
        }),
      );
      expect(screen.getByText("hosts.authentication")).toBeTruthy();

      cleanup();
      authMocks.phone = true;
      await renderPanel();
      expect(await protocolList()).not.toContain("Serial");
    } finally {
      undo();
    }
  });
});

describe("QuickConnectPanel missing details", () => {
  it("disables connecting with an address and no user name", async () => {
    registerDefaults();
    const onConnect = await renderPanel();
    fireEvent.change(
      screen.getByPlaceholderText("newUi.sidebar.quickConnect.hostPlaceholder"),
      { target: { value: "10.0.0.1" } },
    );
    const button = () =>
      screen.getByText(buttonName("nav.terminal")).closest("button")!;
    expect(button().disabled).toBe(false);
    const user = screen.getByPlaceholderText(
      "newUi.sidebar.quickConnect.usernamePlaceholder",
    );
    fireEvent.focus(user);
    fireEvent.change(user, { target: { value: "" } });
    expect(button().disabled).toBe(true);
    fireEvent.keyDown(user, { key: "Enter" });
    expect(onConnect).not.toHaveBeenCalled();
  });
});
