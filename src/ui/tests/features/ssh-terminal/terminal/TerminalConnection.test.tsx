import { describe, it, expect, vi, afterEach } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

const tabs = vi.hoisted(() => ({ openSingletonTab: vi.fn() }));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  useTabs: () => tabs,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

import { TerminalConnection } from "../../../../features/ssh-terminal/terminal/view/TerminalConnection";
import { fixture } from "./session-fixture";
import { setShellHosts } from "@/registry/shell-bridge";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  tabs.openSingletonTab.mockClear();
});

function mount(host = {}) {
  const f = fixture({ id: 4, name: "web-1", ...host });
  const edit = vi.fn();
  const close = vi.fn();
  render(
    <TerminalConnection
      session={f.session}
      onEditHost={edit}
      onClose={close}
    />,
  );
  return { ...f, edit, close };
}

const card = () =>
  document.querySelector<HTMLElement>("[data-slot=connection-screen]");

describe("TerminalConnection", () => {
  it("shows nothing while idle or connected", () => {
    const { session } = mount();
    expect(card()).toBeNull();
    act(() => session.set({ isConnected: true }));
    expect(card()).toBeNull();
  });

  it("covers the terminal while connecting, after a short wait", () => {
    vi.useFakeTimers();
    const { session } = mount();
    act(() => session.set({ isConnecting: true }));
    const layer = card()!;
    expect(layer.getAttribute("data-status")).toBe("connecting");
    expect(layer.className).toContain("pointer-events-none");
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByText("web-1")).toBeTruthy();
    expect(screen.getByText("test@localhost:22")).toBeTruthy();
  });

  it("offers Retry, Edit host and Close once the connect fails", () => {
    const { session, edit, close } = mount();
    const reconnect = vi
      .spyOn(session, "reconnect")
      .mockImplementation(() => {});
    act(() =>
      session.set({
        isConnecting: false,
        connectionError: "SSH connection failed: connect ECONNREFUSED",
      }),
    );
    expect(screen.getByText("connection.failed")).toBeTruthy();
    expect(screen.getByText("connection.reason.refused")).toBeTruthy();
    fireEvent.click(screen.getByText("connection.retry"));
    expect(reconnect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("connection.editHost"));
    expect(edit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("connection.close"));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("says so when the host is gone or no longer shared", () => {
    const { session } = mount();
    act(() => session.set({ showDisconnected: true }));
    act(() => setShellHosts([]));
    expect(screen.getByText("connection.hostGone")).toBeTruthy();
    expect(screen.queryByText("connection.lost")).toBeNull();
    act(() => setShellHosts([], false));
    expect(screen.getByText("connection.lost")).toBeTruthy();
  });

  it("says the connection was lost and offers Reconnect", () => {
    const { session } = mount();
    act(() => session.set({ showDisconnected: true }));
    expect(screen.getByText("connection.lost")).toBeTruthy();
    expect(screen.getByText("connection.reconnect")).toBeTruthy();
  });

  it("swaps Edit host for the access request when the host needs one", () => {
    const { session } = mount();
    act(() =>
      session.set({
        connectionError: "Access needs approval",
        accessRequestTab: "access-requests",
        accessRequestVerify: false,
      }),
    );
    expect(screen.queryByText("connection.editHost")).toBeNull();
    fireEvent.click(screen.getByText("terminal.requestAccess"));
    expect(tabs.openSingletonTab).toHaveBeenCalledWith("access-requests", {
      data: { hostId: 4 },
    });
  });

  it("steps aside while a login prompt is open", () => {
    const { session } = mount();
    act(() =>
      session.set({
        connectionError: "Auth failed",
        passphrase: true,
      }),
    );
    expect(card()).toBeNull();
  });

  it("shows a link's line and why it dropped, with Reconnect", () => {
    const { session } = mount({ id: undefined, name: "COM3" });
    session.props.link = { detail: "COM3 | 9600 8N1", open: vi.fn() };
    const reconnect = vi.spyOn(session, "reconnect").mockReturnValue();
    act(() => session.set({ showDisconnected: true }));
    expect(screen.getByText("COM3 | 9600 8N1")).toBeTruthy();
    fireEvent.click(screen.getByText("connection.reconnect"));
    expect(reconnect).toHaveBeenCalled();
  });
});
