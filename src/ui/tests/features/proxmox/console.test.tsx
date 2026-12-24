import { cleanup, render } from "@testing-library/react";
import { AxiosError, AxiosHeaders } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginHostRecord, TabProps, TermixApp } from "@/app-api";
import type { TerminalLink } from "@/types/ssh-terminal/terminal-link";

const m = vi.hoisted(() => ({
  shown: vi.fn(),
  wsUrl: vi.fn(async (): Promise<unknown> => ({
    url: "ws://x/console",
    protocols: [],
  })),
  post: vi.fn(),
}));
vi.mock("@/lib/plugin-transport", () => ({ pluginWsUrl: m.wsUrl }));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/plugin-host/component-registry", () => ({
  PluginComponent: (props: Record<string, unknown>) => {
    m.shown(props);
    return null;
  },
}));

import {
  errorText,
  guestOf,
  isProxmoxHost,
  messageOf,
  nodeOf,
  setProxmoxApp,
} from "@/features/proxmox/api";
import { createConsoleLink } from "@/features/proxmox/console-link";
import {
  GuestScreenTab,
  GuestTerminalTab,
} from "@/features/proxmox/ConsoleTab";

class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket;
  readyState = 1;
  sent: unknown[] = [];
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (event: { data: string }) => void;
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  send(raw: string) {
    this.sent.push(JSON.parse(raw));
  }
  close() {
    this.readyState = 3;
  }
  says(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("WebSocket", FakeSocket);
  setProxmoxApp({
    api: { post: m.post },
    t: (key: string) => key,
  } as unknown as TermixApp);
});
afterEach(() => {
  cleanup();
  setProxmoxApp(null);
  vi.unstubAllGlobals();
});

describe("a text console", () => {
  const start = async () => {
    const events = {
      onOpen: vi.fn(),
      onData: vi.fn(),
      onRecording: vi.fn(),
      onClose: vi.fn(),
    };
    const line = createConsoleLink({
      hostId: 7,
      vmid: 101,
      kind: "shell",
      detail: "101 | pve",
    }).open(events, { cols: 80, rows: 24 });
    await vi.waitFor(() => expect(m.wsUrl).toHaveBeenCalled());
    await Promise.resolve();
    return { events, line, socket: FakeSocket.last };
  };

  it("carries input, output and the size", async () => {
    const { events, line, socket } = await start();
    line.resize!(100, 30);
    socket.sent = [];
    socket.onopen!();
    expect(socket.sent).toEqual([
      {
        type: "connect",
        data: { hostId: 7, vmid: 101, kind: "shell", cols: 100, rows: 30 },
      },
    ]);
    socket.says({ type: "connected" });
    socket.says({ type: "output", data: "root@web:~# " });
    expect(events.onOpen).toHaveBeenCalled();
    expect(events.onData).toHaveBeenCalledWith("root@web:~# ");
    line.write("ls\r");
    line.resize!(120, 40);
    expect(socket.sent.slice(1)).toEqual([
      { type: "input", data: "ls\r" },
      { type: "resize", data: { cols: 120, rows: 40 } },
    ]);
    line.close();
    socket.onclose!();
    expect(events.onClose).not.toHaveBeenCalled();
  });

  it("says once why it ended", async () => {
    const { events, socket } = await start();
    socket.says({
      type: "error",
      key: "features.proxmox.errors.notRunning",
    });
    socket.onclose!();
    expect(events.onClose.mock.calls).toEqual([["errors.notRunning"]]);
    const again = await start();
    again.socket.says({ type: "disconnected" });
    expect(again.events.onClose).toHaveBeenCalledWith("errors.closed");
  });

  it("passes on the recording and why a session was refused", async () => {
    const { events, line, socket } = await start();
    socket.says({ type: "recording", active: true, required: true });
    expect(events.onRecording).toHaveBeenCalledWith({
      active: true,
      required: true,
    });
    line.setRecording!(false);
    expect(socket.sent.at(-1)).toEqual({ type: "set_recording", on: false });
    socket.says({ type: "error", code: "RECORDING_REQUIRED", message: "no" });
    expect(events.onClose.mock.calls).toEqual([
      ["features.session-recording.live.refused"],
    ]);
  });

  it("says when there is no way to the server", async () => {
    m.wsUrl.mockResolvedValueOnce(null);
    const first = await start();
    await vi.waitFor(() =>
      expect(first.events.onClose).toHaveBeenCalledWith("errors.console"),
    );
    m.wsUrl.mockRejectedValueOnce(new Error("no"));
    const second = await start();
    await vi.waitFor(() =>
      expect(second.events.onClose).toHaveBeenCalledWith("errors.console"),
    );
  });
});

describe("the console tabs", () => {
  const props = (kind: string) =>
    ({
      tab: { id: "t1", data: { hostId: 7, vmid: 101, name: "web", kind } },
      host: { id: "7", name: "pve" },
      label: "web",
      isVisible: true,
      shell: { closeTab: vi.fn() },
    }) as unknown as TabProps;
  const last = () => m.shown.mock.lastCall![0];

  it("run a shell in the built-in terminal, on one link", () => {
    const tab = props("shell");
    const view = render(<GuestTerminalTab {...tab} />);
    const { link } = last() as { link: TerminalLink };
    expect(last()).toMatchObject({ id: "terminal.link", name: "web" });
    expect(link.detail).toBe("101 | pve");
    view.rerender(<GuestTerminalTab {...tab} isVisible={false} />);
    expect(last().link).toBe(link);
    last().onClose();
    expect(tab.shell.closeTab).toHaveBeenCalledWith("t1");
  });

  it("draw a screen in the remote desktop", async () => {
    render(<GuestScreenTab {...props("screen")} />);
    expect(last()).toMatchObject({
      id: "remote-desktop.screen",
      name: "web",
      detail: "pve",
    });
    m.post.mockResolvedValueOnce({ data: { token: "tok" } });
    expect(await last().openScreen()).toEqual({ token: "tok" });
    expect(m.post).toHaveBeenCalledWith("/guests/7/101/screen");
    m.post.mockRejectedValueOnce(answer("features.proxmox.errors.notRunning"));
    await expect(last().openScreen()).rejects.toThrow("errors.notRunning");
  });
});

function answer(key: unknown) {
  return new AxiosError("no", undefined, undefined, undefined, {
    data: { key },
    status: 502,
    statusText: "",
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

describe("what the server said", () => {
  it("is shown when it is this feature's text", () => {
    expect(errorText(answer("features.proxmox.errors.hostKey"))).toBe(
      "errors.hostKey",
    );
    expect(errorText(answer("something.else"))).toBe("errors.connect");
    expect(errorText(new Error("raw"))).toBe("errors.connect");
    expect(messageOf(7, "errors.closed")).toBe("errors.closed");
    setProxmoxApp(null);
    expect(() => errorText(new Error("raw"))).toThrow();
  });
});

describe("the link between a guest and its host", () => {
  const host = (proxmox: unknown) =>
    ({ id: "8", pluginSettings: { proxmox } }) as unknown as PluginHostRecord;

  it("reads the settings 26.12 saved, also as text", () => {
    const link = { source: "proxmox", sourceHostId: 7, vmid: 101 };
    const expected = { vmid: 101, hostId: 7, syncId: null };
    expect(guestOf(host({ proxmoxConfig: { source: link } }))).toEqual(
      expected,
    );
    expect(
      guestOf(host({ proxmoxConfig: JSON.stringify({ source: link }) })),
    ).toEqual(expected);
    for (const broken of [null, "{", [], { source: { vmid: 1 } }])
      expect(guestOf(host({ proxmoxConfig: broken }))).toBeNull();
    expect(isProxmoxHost(host({ enableProxmox: true }))).toBe(true);
    expect(isProxmoxHost(host(undefined))).toBe(false);
  });

  it("goes by the number when nothing has the sync id", () => {
    const hosts = [{ id: "7", syncId: "a" }] as unknown as PluginHostRecord[];
    expect(nodeOf({ hostId: 7, syncId: "z" }, hosts)).toBe(hosts[0]);
    expect(nodeOf({ hostId: 1, syncId: "a" }, hosts)).toBe(hosts[0]);
    expect(nodeOf({ hostId: 1, syncId: null }, hosts)).toBeUndefined();
  });
});
