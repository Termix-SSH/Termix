import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import GuacamoleApp from "@/features/remote-desktop/GuacamoleApp";

const state = vi.hoisted(() => ({
  desktop: false,
  settings: {} as Record<string, unknown>,
  connect: undefined as undefined | (() => Promise<void>),
  retry: vi.fn(),
  token: vi.fn(),
  reset: vi.fn(),
  addLog: vi.fn(),
  clearLogs: vi.fn(),
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHost: () => ({
    id: 1,
    name: "RDP host",
    ip: "192.0.2.1",
    pluginSettings: { "remote-desktop": state.settings },
  }),
  useTranslation: () => ({ t: (key: string) => key }),
  useTabs: () => ({}),
  logActivity: async () => {},
  useConnectionRetry: ({ connect }: { connect: () => Promise<void> }) => {
    state.connect = connect;
    return {
      retryNow: state.retry,
      reset: state.reset,
      markConnected: vi.fn(),
      markFailed: vi.fn(),
    };
  },
}));
vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isElectron: () => state.desktop,
}));
vi.mock("@/lib/connection-origin", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveConnectionOrigin: async () => "remote",
}));
vi.mock("@/plugin-host/desktop", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  remoteServerUrl: async () => null,
}));
vi.mock(
  "@/ssh/connection-log/ConnectionLogContext",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    ConnectionLogProvider: ({ children }: { children: React.ReactNode }) =>
      children,
    useConnectionLog: () => ({
      addLog: state.addLog,
      clearLogs: state.clearLogs,
    }),
  }),
);
vi.mock("@/components/connection/ConnectionScreen", () => ({
  ConnectionScreen: ({
    status,
    onManualRetry,
  }: {
    status: string;
    onManualRetry?: () => void;
  }) => (
    <button onClick={onManualRetry}>
      {status === "connecting" ? "connecting" : "disconnected"}
    </button>
  ),
}));
vi.mock("@/features/remote-desktop/guacamole-api", () => ({
  getGuacdStatus: async () => ({
    enabled: true,
    guacd: { status: "connected" },
  }),
  getGuacamoleTokenFromHost: state.token,
  getGuacamoleToken: vi.fn(),
  remoteByDefault: async () => false,
}));
vi.mock("@/features/remote-desktop/GuacamoleDisplay.tsx", () => ({
  GuacamoleDisplay: ({
    onLost,
    onConnect,
    connectionConfig,
  }: {
    connectionConfig: { connectionOrigin: string };
    onLost: () => void;
    onConnect: () => void;
  }) => (
    <div data-testid="display" data-origin={connectionConfig.connectionOrigin}>
      <button onClick={onConnect}>Connected</button>
      <button onClick={onLost}>Lose session</button>
    </div>
  ),
}));
vi.mock("@/features/remote-desktop/GuacamoleToolbar.tsx", () => ({
  GuacamoleToolbar: ({ onDisconnect }: { onDisconnect?: () => void }) => (
    <button onClick={onDisconnect}>End session</button>
  ),
}));
vi.mock("@/features/remote-desktop/GuacamoleFileBrowser.tsx", () => ({
  GuacamoleFileBrowser: () => null,
}));

beforeEach(() => {
  vi.clearAllMocks();
  state.desktop = false;
  state.settings = { enableRdp: true };
  state.token.mockResolvedValue({ token: "test-token" });
  state.retry.mockImplementation(() => {
    void state.connect?.();
  });
});
afterEach(cleanup);

async function connect(protocol: "rdp" | "vnc" = "rdp") {
  render(<GuacamoleApp hostId="1" protocol={protocol} />);
  fireEvent.click(await screen.findByText("Connected"));
  state.retry.mockClear();
}

describe("RDP automatic reconnection", () => {
  it("opens a default host locally when its frame cannot reach the linked server", async () => {
    state.desktop = true;
    await connect();
    expect(state.token.mock.calls[0][1]).toBe("local");
    expect(screen.getByTestId("display").getAttribute("data-origin")).toBe(
      "local",
    );
  });

  it.each([undefined, true])(
    "preserves automatic reconnect when the setting is %s",
    async (value) => {
      state.settings.rdpAutoReconnect = value;
      await connect();
      fireEvent.click(screen.getByText("Lose session"));
      await waitFor(() => expect(state.retry).toHaveBeenCalledTimes(1));
    },
  );

  it("stays disconnected when disabled, but allows a manual retry", async () => {
    state.settings.rdpAutoReconnect = false;
    await connect();
    fireEvent.click(screen.getByText("Lose session"));
    const retry = await screen.findByText("disconnected");
    expect(state.retry).not.toHaveBeenCalled();
    expect(state.token).toHaveBeenCalledTimes(1);
    fireEvent.click(retry);
    await waitFor(() => expect(state.token).toHaveBeenCalledTimes(2));
    expect(state.retry).toHaveBeenCalledTimes(1);
  });

  it("does not disable reconnection for another protocol on the same host", async () => {
    state.settings.rdpAutoReconnect = false;
    await connect("vnc");
    fireEvent.click(screen.getByText("Lose session"));
    await waitFor(() => expect(state.retry).toHaveBeenCalledTimes(1));
  });
});

describe("Disconnect from the toolbar", () => {
  it("ends the session until Reconnect, with no automatic retry", async () => {
    await connect();
    fireEvent.click(screen.getByText("End session"));
    const reconnect = await screen.findByText("disconnected");
    expect(screen.queryByTestId("display")).toBeNull();
    expect(state.retry).not.toHaveBeenCalled();
    fireEvent.click(reconnect);
    await waitFor(() => expect(state.token).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId("display")).toBeTruthy();
  });
});

describe("second factor before connecting", () => {
  it("asks in the session, and Cancel stops trying", async () => {
    state.token.mockRejectedValueOnce(
      Object.assign(new Error("Verify first"), {
        code: "access-required",
        requestTab: "connect-verify",
        requestKind: "verify",
      }),
    );
    render(<GuacamoleApp hostId="1" protocol="rdp" />);
    expect(await screen.findByText("auth.stepUp.connect")).toBeTruthy();
    fireEvent.click(screen.getByText("common.cancel"));
    await waitFor(() =>
      expect(screen.queryByText("auth.stepUp.connect")).toBeNull(),
    );
    expect(state.token).toHaveBeenCalledTimes(1);
    expect(screen.getByText("disconnected")).toBeTruthy();
  });
});
