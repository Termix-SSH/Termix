import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Monitor, Terminal } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  useSshAuthProviders: () => ({ providers: [] }),
}));
vi.mock("@/registry/plugin-store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePluginStore: () => ({ settled: true }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { QuickConnectPanel } from "@/sidebar/QuickConnectPanel";
import { requestDraft, savedHostsFor } from "@/sidebar/connect-request";
import { registerHostProtocol } from "@/registry/host-protocols";
import { takePendingManageRequest } from "@/manage/manage-requests";
import type { DesktopConnectRequest } from "@/types/desktop-bridge";
import {
  registerHostAction,
  resetHostContributions,
} from "@/registry/host-contributions";

const rdpOn = (host: { pluginSettings?: Record<string, unknown> }) =>
  (host.pluginSettings?.["remote-desktop"] as { enableRdp?: boolean })
    ?.enableRdp === true;

let removeRdp: () => void = () => {};

function registerRdp() {
  removeRdp = registerHostProtocol({
    id: "rdp",
    pluginId: "remote-desktop",
    settingKey: "enableRdp",
    portKey: "rdpPort",
    defaultPort: 3389,
    titleKey: "rdp",
    icon: Monitor as never,
    quickConnect: { showDomain: true, fields: [] },
  });
  registerHostAction({
    id: "rdp",
    titleKey: "rdp",
    icon: Monitor,
    kind: "connect",
    tabType: "rdp",
    when: rdpOn as never,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  registerHostAction({
    id: "terminal",
    titleKey: "nav.terminal",
    icon: Terminal,
    kind: "connect",
    tabType: "terminal",
    when: (host) => !!host.enableSsh,
  });
});
afterEach(() => {
  cleanup();
  act(() => removeRdp());
  removeRdp = () => {};
  resetHostContributions();
  vi.useRealTimers();
  takePendingManageRequest();
});

const sshLink: DesktopConnectRequest = {
  protocol: "ssh",
  from: "link",
  host: "box.lan",
  port: 2222,
  username: "jane",
  hadPassword: true,
};
const rdpFile: DesktopConnectRequest = {
  protocol: "rdp",
  from: "file",
  fileName: "office.rdp",
  host: "pc.lan",
  username: "jane",
  domain: "CORP",
  gatewayHost: "gw.lan",
  loadBalance: "tsv://farm",
  program: "||evil",
  programArgs: "/run",
  wants: { clipboard: true, drives: true, printers: true },
};

async function ask(request: DesktopConnectRequest, savedHosts: object[] = []) {
  const onConnect = vi.fn();
  const onDone = vi.fn();
  await act(async () => {
    render(
      <QuickConnectPanel
        request={request}
        savedHosts={savedHosts as never}
        onConnect={onConnect}
        onRequestDone={onDone}
      />,
    );
  });
  return { onConnect, onDone };
}
const pass = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
const connectButton = () =>
  screen
    .getAllByRole("button")
    .find((button) => button.textContent?.includes("connectToAction"))!;
const address = () =>
  screen.getByPlaceholderText(/hostPlaceholder|192\.168\.1\.1/);

describe("a link or file that asks to connect", () => {
  it("never connects by itself, or on a key press right away", async () => {
    const { onConnect, onDone } = await ask(sshLink);
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(connectButton());
    fireEvent.keyDown(address(), { key: "Enter" });
    await pass(900);
    fireEvent.click(connectButton());
    expect(onConnect).not.toHaveBeenCalled();
    await pass(60_000);
    expect(onConnect).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("connects to what it shows once someone says so", async () => {
    const { onConnect, onDone } = await ask(sshLink);
    expect((address() as HTMLInputElement).value).toBe("box.lan");
    expect(screen.getByDisplayValue("2222")).toBeTruthy();
    expect(screen.getByDisplayValue("jane")).toBeTruthy();
    expect(screen.getByText(/passwordIgnored|was ignored/)).toBeTruthy();
    await pass(1_100);
    fireEvent.click(connectButton());
    expect(onConnect).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        ip: "box.lan",
        port: 2222,
        username: "jane",
        password: "",
      }),
      "terminal",
    );
    expect(onDone).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("cancels at once and saves as a host without connecting", async () => {
    const { onConnect, onDone } = await ask(sshLink);
    fireEvent.click(screen.getByText(/common\.cancel|^Cancel$/));
    expect(onDone).toHaveBeenCalledExactlyOnceWith(true);
    await pass(1_100);
    fireEvent.click(screen.getByText(/connectRequest\.save$|Save as host/));
    expect(takePendingManageRequest()).toMatchObject({
      kind: "host",
      hostId: null,
      draft: {
        ip: "box.lan",
        port: 2222,
        username: "jane",
        protocol: "ssh",
      },
    });
    expect(onConnect).not.toHaveBeenCalled();
  });

  it("offers a saved host with the same address", async () => {
    const saved = {
      id: "7",
      name: "box",
      ip: "BOX.lan",
      port: 2222,
      enableSsh: true,
    };
    const { onConnect } = await ask(sshLink, [
      { id: "6", name: "other", ip: "other.lan", enableSsh: true },
      { id: "8", name: "no ssh", ip: "box.lan", port: 2222, enableSsh: false },
      saved,
    ]);
    await pass(1_100);
    const buttons = screen
      .getAllByRole("button")
      .filter((b) => /connectSaved|Connect to box$/.test(b.textContent ?? ""));
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onConnect).toHaveBeenCalledExactlyOnceWith(saved, "terminal");
  });

  it("matches a saved host by address, port and user", () => {
    const actions = [{ tabType: "terminal", when: () => true }] as never;
    const names = (request: object, hosts: object[]) =>
      savedHostsFor(
        { protocol: "ssh", from: "link", host: "box.lan", ...request },
        hosts as never,
        actions,
      ).map((item) => item.host.name);
    const hosts = [
      { name: "plain", ip: "box.lan", port: 22, username: "root" },
      { name: "other port", ip: "box.lan", port: 2222, username: "root" },
      { name: "other user", ip: "box.lan", port: 22, username: "bob" },
      { name: "credential", ip: "box.lan", port: 22 },
    ];
    expect(names({ username: "root" }, hosts)).toEqual(["plain", "credential"]);
    expect(names({ username: "root", port: 2222 }, hosts)).toEqual([
      "other port",
    ]);
    expect(names({}, hosts)).toEqual(["plain", "other user", "credential"]);
    expect(names({ host: "::1" }, [{ name: "v6", ip: "[::1]" }])).toEqual([
      "v6",
    ]);
  });

  it("shares nothing and runs nothing from a .rdp file until turned on", async () => {
    registerRdp();
    const { onConnect } = await ask(rdpFile);
    expect(screen.getByText("||evil /run")).toBeTruthy();
    expect(screen.getByText("gw.lan")).toBeTruthy();
    const switches = screen.getAllByRole("switch");
    expect(switches).toHaveLength(4);
    for (const item of switches)
      expect(item.getAttribute("aria-checked")).toBe("false");
    await pass(1_100);
    fireEvent.click(connectButton());
    const fields = onConnect.mock.calls[0][0].quickConnectLogin.fields;
    expect(onConnect.mock.calls[0][0].port).toBe(3389);
    expect(fields).toEqual({
      domain: "CORP",
      "gateway-hostname": "gw.lan",
      "load-balance-info": "tsv://farm",
      "disable-copy": "true",
      "disable-paste": "true",
      "enable-drive": "false",
      "enable-printing": "false",
    });
  });

  it("does what the switches say", async () => {
    registerRdp();
    const { onConnect } = await ask(rdpFile);
    await pass(1_100);
    for (const item of screen.getAllByRole("switch")) fireEvent.click(item);
    fireEvent.click(connectButton());
    expect(onConnect.mock.calls[0][0].quickConnectLogin.fields).toMatchObject({
      "disable-copy": "false",
      "disable-paste": "false",
      "enable-drive": "true",
      "enable-printing": "true",
      "remote-app": "||evil",
      "remote-app-args": "/run",
    });
  });

  it("plays the sound where the file or link says", async () => {
    registerRdp();
    const { onConnect } = await ask({ ...rdpFile, sound: "server" });
    await pass(1_100);
    fireEvent.click(connectButton());
    expect(onConnect.mock.calls[0][0].quickConnectLogin.fields.sound).toBe(
      "server",
    );
  });

  it("saves the sound the way hosts keep it", () => {
    const typed = { host: "pc.lan", port: "", username: "", domain: "" };
    const saved = (sound?: "here" | "server" | "off") =>
      requestDraft(
        { protocol: "rdp", from: "link", host: "pc.lan", sound },
        typed,
      ).protocolSettings;
    expect(saved("server")).toEqual({
      guacamoleConfig: { "disable-audio": true, "server-audio": true },
    });
    expect(saved("here")).toEqual({
      guacamoleConfig: { "disable-audio": false },
    });
    expect(saved()).toBeUndefined();
  });

  it("does not turn into SSH while Remote desktop is off", async () => {
    const { onConnect } = await ask(rdpFile);
    await pass(10_000);
    expect(
      screen
        .queryAllByRole("button")
        .filter((b) => /connectToAction/.test(b.textContent ?? "")),
    ).toEqual([]);
    fireEvent.keyDown(address(), { key: "Enter" });
    expect(onConnect).not.toHaveBeenCalled();
    expect(
      screen.getByText(/protocolOff|can't use Remote desktop/),
    ).toBeTruthy();
  });
});
