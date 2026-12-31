import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import GuacamoleApp from "@/features/remote-desktop/GuacamoleApp";

const state = vi.hoisted(() => ({
  desktop: false,
  codecs: "vp9,av1",
  settings: {} as Record<string, unknown>,
  connect: undefined as undefined | (() => Promise<void>),
  retry: vi.fn(),
  token: vi.fn(),
  reset: vi.fn(),
  fail: undefined as undefined | ((error: string) => void),
  displays: undefined as undefined | ((displays: unknown) => void),
  quickToken: vi.fn(),
  addLog: vi.fn(),
  clearLogs: vi.fn(),
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHost: () => ({
    id: 1,
    name: "Desk",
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
    detail,
    errorDetail,
  }: {
    status: string;
    detail?: string;
    errorDetail?: string | null;
  }) => (
    <p>
      {status}: {detail}: {errorDetail}
    </p>
  ),
}));
vi.mock("@/features/remote-desktop/guacamole-api", async (original) => ({
  ...(await original<object>()),
  getRemoteDesktopStatus: async () => ({ enabled: true }),
  getGuacamoleTokenFromHost: state.token,
  getGuacamoleToken: state.quickToken,
}));
vi.mock("@/features/remote-desktop/GuacamoleDisplay.tsx", () => ({
  GuacamoleDisplay: ({
    onError,
    onDisplays,
  }: {
    onError: (error: string) => void;
    onDisplays: (displays: unknown) => void;
  }) => {
    state.fail = onError;
    state.displays = onDisplays;
    return <div data-testid="display" />;
  },
}));
vi.mock("@/features/remote-desktop/GuacamoleToolbar.tsx", () => ({
  GuacamoleToolbar: ({
    displays,
  }: {
    displays?: { list: unknown[] } | null;
  }) => <p>monitors: {displays?.list.length ?? 0}</p>,
}));
vi.mock("@/features/remote-desktop/rustdesk-video.ts", () => ({
  supportedRustdeskCodecs: async () => state.codecs,
}));
vi.mock("@/features/remote-desktop/GuacamoleFileBrowser.tsx", () => ({
  GuacamoleFileBrowser: () => null,
}));

beforeEach(() => {
  vi.clearAllMocks();
  state.codecs = "vp9,av1";
  state.settings = { enableRustdesk: true, rustdeskId: "422251264" };
  state.token.mockResolvedValue({ token: "test-token" });
  state.quickToken.mockResolvedValue({ token: "quick-token" });
  state.retry.mockImplementation(() => {
    void state.connect?.();
  });
});
afterEach(cleanup);

const login = (call: number) => state.token.mock.calls[call][2].login;
const rustdesk = (call: number) => state.token.mock.calls[call][2].rustdesk;

async function open() {
  render(<GuacamoleApp hostId="1" protocol="rustdesk" />);
  await screen.findByTestId("display");
}

function answer(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByText("remoteDesktop.connect"));
}

describe("RustDesk sessions", () => {
  it("sends the browser's codecs and names the device by its ID", async () => {
    await open();
    expect(rustdesk(0)).toMatchObject({ codecs: "vp9,av1" });
    expect(screen.getByText(/RustDesk \| 422251264/)).toBeTruthy();
    act(() => state.displays!({ current: 0, list: [{}, {}] }));
    expect(screen.getByText("monitors: 2")).toBeTruthy();
  });

  it("asks for the password, then the code, and connects again", async () => {
    await open();
    act(() => state.fail!("rustdesk-password-wrong"));
    expect(
      screen.getByText("remoteDesktop.rustdesk.passwordWrong"),
    ).toBeTruthy();
    answer("hosts.guac.password", "pw");
    await screen.findByTestId("display");
    expect(login(1)).toEqual({ password: "pw" });

    act(() => state.fail!("rustdesk-2fa-required"));
    answer("remoteDesktop.rustdesk.code", "123456");
    await screen.findByTestId("display");
    expect(login(2)).toEqual({ password: "pw" });
    expect(rustdesk(2)).toMatchObject({ code: "123456" });

    // The code is spent, so the next connect goes without it.
    await act(async () => {
      await state.connect!();
    });
    expect(login(3)).toEqual({ password: "pw" });
    expect(rustdesk(3).code).toBeUndefined();
  });

  it("ends the session when the prompt is cancelled", async () => {
    await open();
    act(() => state.fail!("rustdesk-password-required"));
    fireEvent.click(screen.getByText("common.cancel"));
    expect(screen.getByText(/^disconnected/)).toBeTruthy();
    expect(state.token).toHaveBeenCalledTimes(1);
  });

  it("shows any other error on the connection screen", async () => {
    await open();
    act(() => state.fail!("The remote device is offline"));
    expect(screen.getByText(/The remote device is offline/)).toBeTruthy();
  });

  it("says why a browser can not play the video", async () => {
    state.codecs = "";
    render(<GuacamoleApp hostId="1" protocol="rustdesk" />);
    // jsdom is not a secure context, like Termix over plain http.
    await screen.findByText(/remoteDesktop.rustdesk.videoNeedsHttps/);
    expect(state.token).not.toHaveBeenCalled();
  });

  it("carries a quick connect's own server", async () => {
    render(
      <GuacamoleApp
        hostId="quick-connect-1"
        protocol="rustdesk"
        quickConnectHost={{
          ip: "422251264",
          connectionType: "rustdesk",
          password: "saved",
          rustdeskFields: { rustdeskIdServer: "10.0.0.9" },
        }}
      />,
    );
    await screen.findByTestId("display");
    expect(state.quickToken.mock.calls[0][0]).toMatchObject({
      protocol: "rustdesk",
      hostname: "422251264",
      password: "saved",
      rustdesk: {
        codecs: "vp9,av1",
        fields: { rustdeskIdServer: "10.0.0.9" },
      },
    });
  });
});

it("shows a screen another feature opens, without a token of its own", async () => {
  const openScreen = vi
    .fn()
    .mockResolvedValueOnce({ token: "tok", sessionId: "s1" })
    .mockRejectedValueOnce(new Error("The guest is off"));
  render(
    <GuacamoleApp
      hostId="0"
      protocol="vnc"
      quickConnectHost={{ name: "vm", ip: "pve1" }}
      openScreen={openScreen}
    />,
  );
  await screen.findByTestId("display");
  expect(openScreen).toHaveBeenCalledTimes(1);
  expect(state.token).not.toHaveBeenCalled();
  expect(state.quickToken).not.toHaveBeenCalled();
  // A reconnect asks for a new one, and shows why it can not.
  await act(async () => {
    await state.connect!().catch(() => {});
  });
  expect(await screen.findByText(/The guest is off/)).toBeTruthy();
});
