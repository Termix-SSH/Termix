import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import GuacamoleApp, {
  type GuacamoleAppHandle,
} from "@/features/remote-desktop/GuacamoleApp";
import { parseGatewayQuestion } from "@/features/remote-desktop/gateway-question";

const state = vi.hoisted(() => ({
  desktop: false,
  settings: {} as Record<string, unknown>,
  login: undefined as unknown,
  connected: vi.fn(),
  connect: undefined as undefined | (() => Promise<void>),
  retry: vi.fn(),
  token: vi.fn(),
  reset: vi.fn(),
  fail: undefined as undefined | ((error: string) => void),
  ask: undefined as undefined | ((question: unknown) => void),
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
    protocolAuth: state.login,
  }),
  useTranslation: () => ({ t: (key: string) => key }),
  useTabs: () => ({}),
  logActivity: async () => {},
  useConnectionRetry: ({ connect }: { connect: () => Promise<void> }) => {
    state.connect = connect;
    return {
      retryNow: state.retry,
      reset: state.reset,
      markConnected: state.connected,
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
    onGatewayQuestion,
  }: {
    onError: (error: string) => void;
    onGatewayQuestion: (question: unknown) => void;
  }) => {
    state.fail = onError;
    state.ask = onGatewayQuestion;
    return <div data-testid="display" />;
  },
}));
vi.mock("@/features/remote-desktop/GuacamoleToolbar.tsx", () => ({
  GuacamoleToolbar: () => null,
}));
vi.mock("@/features/remote-desktop/GuacamoleFileBrowser.tsx", () => ({
  GuacamoleFileBrowser: () => null,
}));

beforeEach(() => {
  vi.clearAllMocks();
  state.settings = { enableRdp: true };
  state.login = undefined;
  state.token.mockResolvedValue({ token: "test-token" });
  state.quickToken.mockResolvedValue({ token: "quick-token" });
  state.retry.mockImplementation(() => {
    void state.connect?.();
  });
});
afterEach(cleanup);

const certificate = {
  kind: "certificate" as const,
  gateway: "gw.test:443",
  fingerprint: "ab".repeat(32),
  subject: "CN=gw.test\nO=Example",
  issuer: "CN=gw.test",
  validTo: "Dec 23 2027",
  reason: "DEPTH_ZERO_SELF_SIGNED_CERT",
  changed: false,
};
const consent = {
  kind: "consent" as const,
  gateway: "gw.test:443",
  text: "Authorized use only",
  digest: "cd".repeat(32),
};
const gateway = (call: number) => state.token.mock.calls[call][2].gateway;

async function open() {
  render(<GuacamoleApp hostId="1" protocol="rdp" />);
  await screen.findByTestId("display");
}

describe("RD Gateway questions", () => {
  it("shows the certificate, then the message, and connects with both answers", async () => {
    await open();
    expect(gateway(0)).toEqual({ fields: undefined });
    act(() => state.ask!(certificate));
    expect(
      screen.getByText("remoteDesktop.gateway.untrustedTitle"),
    ).toBeTruthy();
    expect(screen.getByText("gw.test:443")).toBeTruthy();
    expect(screen.getByText("CN=gw.test, O=Example")).toBeTruthy();
    expect(
      screen.getByText(Array(32).fill("AB").join(":"), { exact: true }),
    ).toBeTruthy();
    fireEvent.click(screen.getByText("remoteDesktop.gateway.trust"));
    await screen.findByTestId("display");
    expect(gateway(1)).toMatchObject({ certificate: certificate.fingerprint });

    act(() => state.ask!(consent));
    expect(screen.getByText("Authorized use only")).toBeTruthy();
    fireEvent.click(screen.getByText("remoteDesktop.gateway.accept"));
    await screen.findByTestId("display");
    expect(gateway(2)).toMatchObject({
      certificate: certificate.fingerprint,
      consent: consent.digest,
    });
  });

  it("warns when the certificate is another one than before", async () => {
    await open();
    act(() => state.ask!({ ...certificate, changed: true }));
    expect(screen.getByText("remoteDesktop.gateway.changedTitle")).toBeTruthy();
    expect(
      screen.getByText("remoteDesktop.gateway.changedDescription"),
    ).toBeTruthy();
  });

  it("keeps each host certificate a farm asks about", async () => {
    await open();
    const ofHost = (name: string) => ({
      ...certificate,
      ofHost: true,
      gateway: name,
    });
    act(() => state.ask!(ofHost("node-1")));
    expect(
      screen.getByText("remoteDesktop.certificate.untrustedTitle"),
    ).toBeTruthy();
    fireEvent.click(screen.getByText("remoteDesktop.gateway.trust"));
    await screen.findByTestId("display");
    act(() => state.ask!(ofHost("node-2")));
    fireEvent.click(screen.getByText("remoteDesktop.gateway.trust"));
    await screen.findByTestId("display");
    expect(gateway(2).certificate).toBeUndefined();
    expect(gateway(2).hosts).toEqual({
      "node-1": certificate.fingerprint,
      "node-2": certificate.fingerprint,
    });
  });

  it.each(["vnc", "ard"])(
    "tells the server a %s session can be asked about a certificate",
    async (protocol) => {
      state.settings = { enableVnc: true, enableArd: true };
      render(<GuacamoleApp hostId="1" protocol={protocol as "vnc" | "ard"} />);
      await screen.findByTestId("display");
      expect(gateway(0)).toEqual({});
      act(() => state.ask!({ ...certificate, ofHost: true, gateway: "desk" }));
      fireEvent.click(screen.getByText("remoteDesktop.gateway.trust"));
      await screen.findByTestId("display");
      expect(gateway(1).hosts).toEqual({ desk: certificate.fingerprint });
    },
  );

  it("ends the session when the person says no", async () => {
    await open();
    act(() => state.ask!(certificate));
    fireEvent.click(screen.getByText("common.cancel"));
    expect(screen.getByText(/^disconnected/)).toBeTruthy();
    expect(state.token).toHaveBeenCalledTimes(1);
  });

  it("shows a refusal on the connection screen", async () => {
    await open();
    act(() => state.fail!("The RD Gateway's policy does not allow this"));
    expect(screen.getByText(/policy does not allow this/)).toBeTruthy();
  });

  it("carries a quick connect's own gateway", async () => {
    render(
      <GuacamoleApp
        hostId="quick-connect-1"
        protocol="rdp"
        quickConnectHost={{
          ip: "desk.inside",
          connectionType: "rdp",
          rdpFields: { "gateway-hostname": "gw.test" },
        }}
      />,
    );
    await screen.findByTestId("display");
    expect(state.quickToken.mock.calls[0][0]).toMatchObject({
      hostname: "desk.inside",
      gateway: { fields: { "gateway-hostname": "gw.test" } },
    });
  });
});

describe("leaving before the session is up", () => {
  it("does not say it is connecting after the login was cancelled", async () => {
    state.login = { rdp: { authType: "none" } };
    render(<GuacamoleApp hostId="1" protocol="rdp" />);
    fireEvent.click(await screen.findByText("common.cancel"));
    expect(screen.getByText(/^disconnected/)).toBeTruthy();
    expect(state.token).not.toHaveBeenCalled();
  });

  it("drops a connect under way when the tab is disconnected", async () => {
    let answer: (value: { token: string }) => void = () => {};
    state.token.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const app = React.createRef<GuacamoleAppHandle>();
    render(<GuacamoleApp ref={app} hostId="1" protocol="rdp" />);
    await waitFor(() => expect(state.token).toHaveBeenCalled());
    state.reset.mockClear();
    act(() => app.current!.disconnect());
    expect(state.reset).toHaveBeenCalled();
    await act(async () => answer({ token: "late" }));
    expect(state.connected).not.toHaveBeenCalled();
    expect(screen.getByText(/^disconnected/)).toBeTruthy();
  });
});

describe("parseGatewayQuestion", () => {
  it("reads both kinds and drops anything else", () => {
    expect(parseGatewayQuestion(JSON.stringify(certificate))).toEqual(
      certificate,
    );
    expect(parseGatewayQuestion(JSON.stringify(consent))).toEqual(consent);
    const own = { ...certificate, ofHost: true };
    expect(parseGatewayQuestion(JSON.stringify(own))).toEqual(own);
    for (const junk of [undefined, "", "{", "null", '"x"', '{"kind":"other"}'])
      expect(parseGatewayQuestion(junk)).toBeNull();
    expect(parseGatewayQuestion('{"kind":"certificate"}')).toBeNull();
  });
});
