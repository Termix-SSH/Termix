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
  markFailed: vi.fn(),
  setViewOnly: vi.fn(),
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
      markFailed: state.markFailed,
    };
  },
}));
vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isElectron: () => state.desktop,
}));
vi.mock("@/api/connection-origin", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveConnectionOrigin: async () => "remote",
}));
vi.mock("@/plugin-host/desktop", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  remoteServerUrl: async () => null,
}));
vi.mock(
  "@/components/connection/ConnectionLogContext",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    ConnectionLogProvider: ({ children }: { children: React.ReactNode }) =>
      children,
  }),
);
vi.mock(
  "@/components/connection/use-connection-log",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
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
vi.mock("@/features/remote-desktop/guacamole-api", async (original) => ({
  ...(await original<object>()),
  getRemoteDesktopStatus: async () => ({ enabled: true }),
  getGuacamoleTokenFromHost: state.token,
  getGuacamoleToken: vi.fn(),
}));
vi.mock("@/features/remote-desktop/GuacamoleDisplay.tsx", async () => {
  const { forwardRef, useImperativeHandle } = await import("react");
  return {
    GuacamoleDisplay: forwardRef(function FakeDisplay(
      {
        onLost,
        onConnect,
        onRecording,
        onViewOnlyChange,
        onFilesystem,
        connectionConfig,
      }: {
        connectionConfig: { connectionOrigin: string };
        onLost: (failure?: string) => void;
        onConnect: () => void;
        onRecording: (state: { active: boolean; required: boolean }) => void;
        onViewOnlyChange: (on: boolean) => void;
        onFilesystem: (filesystem: object) => void;
      },
      ref,
    ) {
      useImperativeHandle(ref, () => ({
        setViewOnly: state.setViewOnly,
        disconnect: () => {},
        isConnected: () => true,
      }));
      return (
        <div
          data-testid="display"
          data-origin={connectionConfig.connectionOrigin}
        >
          <button
            onClick={() => {
              onViewOnlyChange(false);
              onConnect();
            }}
          >
            Connected
          </button>
          <button onClick={() => onLost()}>Lose session</button>
          <button onClick={() => onLost("The server ended the session")}>
            Sign out
          </button>
          <button onClick={() => onFilesystem({})}>Mount drive</button>
          <button
            onClick={() => onRecording({ active: true, required: false })}
          >
            Record
          </button>
        </div>
      );
    }),
  };
});
vi.mock("@/features/remote-desktop/GuacamoleToolbar.tsx", () => ({
  GuacamoleToolbar: ({
    onDisconnect,
    onToggleViewOnly,
    onToggleFileBrowser,
  }: {
    onDisconnect?: () => void;
    onToggleViewOnly?: () => void;
    onToggleFileBrowser?: () => void;
  }) => (
    <>
      <button onClick={onDisconnect}>End session</button>
      <button onClick={onToggleViewOnly}>View only</button>
      <button onClick={onToggleFileBrowser}>Files</button>
    </>
  ),
}));
vi.mock("@/features/remote-desktop/GuacamoleFileBrowser.tsx", () => ({
  GuacamoleFileBrowser: () => <div>Drive panel</div>,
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

  it("stays signed out when the server ended the session", async () => {
    await connect();
    fireEvent.click(screen.getByText("Sign out"));
    expect(await screen.findByText("disconnected")).toBeTruthy();
    expect(state.retry).not.toHaveBeenCalled();
  });

  it("gives up on a session that keeps dropping right after it opens", async () => {
    await connect();
    for (let i = 0; i < 3; i++) {
      fireEvent.click(screen.getByText("Lose session"));
      fireEvent.click(await screen.findByText("Connected"));
    }
    expect(state.retry).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByText("Lose session"));
    expect(await screen.findByText("disconnected")).toBeTruthy();
    expect(state.retry).toHaveBeenCalledTimes(3);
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
    expect(
      await screen.findByText(
        "Prove your second factor to connect to this host.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByText("Cancel"));
    await waitFor(() =>
      expect(
        screen.queryByText("Prove your second factor to connect to this host."),
      ).toBeNull(),
    );
    expect(state.token).toHaveBeenCalledTimes(1);
    expect(screen.getByText("disconnected")).toBeTruthy();
  });
});

describe("a recorded session", () => {
  const mark = "features.session-recording.live.on";

  it("shows the mark once the engine says it records", async () => {
    await connect();
    expect(screen.queryByText(mark)).toBeNull();
    fireEvent.click(screen.getByText("Record"));
    expect(screen.getByText(mark)).toBeTruthy();
  });

  it("shows it for an older linked server, which only tells it with the token", async () => {
    state.token.mockResolvedValue({ token: "test-token", recorded: true });
    await connect("vnc");
    expect(screen.getByText(mark)).toBeTruthy();
  });

  it("does not try again when it has to be recorded and can't be", async () => {
    state.token.mockRejectedValue(
      Object.assign(new Error("no"), { code: "RECORDING_REQUIRED" }),
    );
    render(<GuacamoleApp hostId="1" protocol="vnc" />);
    await waitFor(() =>
      expect(state.addLog).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "features.session-recording.live.refused",
        }),
      ),
    );
    expect(state.markFailed).not.toHaveBeenCalled();
  });
});

describe("a saved login with no password", () => {
  it("asks once with the user name filled in, then connects", async () => {
    state.token.mockResolvedValueOnce({
      needsLogin: { username: "deploy", domain: "corp" },
    });
    render(<GuacamoleApp hostId="1" protocol="rdp" />);
    const password = await screen.findByLabelText("hosts.guac.password");
    expect(
      (screen.getByLabelText("hosts.guac.username") as HTMLInputElement).value,
    ).toBe("deploy");
    expect(state.token).toHaveBeenCalledTimes(1);
    expect(state.markFailed).not.toHaveBeenCalled();

    fireEvent.change(password, { target: { value: "typed" } });
    fireEvent.click(screen.getByText("remoteDesktop.connect"));

    expect(await screen.findByTestId("display")).toBeTruthy();
    expect(state.token.mock.calls[1][2].login).toEqual({
      username: "deploy",
      password: "typed",
      domain: "corp",
    });
  });
});

describe("View only", () => {
  it("stays on over a reconnect", async () => {
    await connect();
    fireEvent.click(screen.getByText("View only"));
    expect(state.setViewOnly).toHaveBeenLastCalledWith(true);
    state.setViewOnly.mockClear();
    fireEvent.click(screen.getByText("Lose session"));
    fireEvent.click(await screen.findByText("Connected"));
    expect(state.setViewOnly).toHaveBeenCalledExactlyOnceWith(true);
  });
});

describe("Drive panel", () => {
  it("drops the old session's drive on reconnect", async () => {
    await connect();
    fireEvent.click(screen.getByText("Mount drive"));
    fireEvent.click(screen.getByText("Files"));
    expect(screen.getByText("Drive panel")).toBeTruthy();
    fireEvent.click(screen.getByText("Lose session"));
    await screen.findByText("Connected");
    expect(screen.queryByText("Drive panel")).toBeNull();
    fireEvent.click(screen.getByText("Mount drive"));
    expect(screen.getByText("Drive panel")).toBeTruthy();
  });
});
