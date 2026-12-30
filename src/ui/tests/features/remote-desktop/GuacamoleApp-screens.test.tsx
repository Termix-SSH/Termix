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
  settings: {} as Record<string, unknown>,
  connect: undefined as undefined | (() => Promise<void>),
  token: vi.fn(),
  openTab: vi.fn(),
  upload: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { success: state.success, error: state.error },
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
  useTabs: () => ({ openSingletonTab: state.openTab }),
  logActivity: async () => {},
  useConnectionRetry: ({ connect }: { connect: () => Promise<void> }) => {
    state.connect = connect;
    return {
      retryNow: () => void state.connect?.(),
      reset: vi.fn(),
      markConnected: vi.fn(),
      markFailed: vi.fn(),
    };
  },
}));
vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isElectron: () => false,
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
    useConnectionLog: () => ({ addLog: vi.fn(), clearLogs: vi.fn() }),
  }),
);
vi.mock("@/components/connection/ConnectionScreen", () => ({
  ConnectionScreen: ({
    errorDetail,
    extraActions,
  }: {
    errorDetail?: string | null;
    extraActions?: React.ReactNode;
  }) => (
    <div>
      <span>{errorDetail}</span>
      {extraActions}
    </div>
  ),
}));
vi.mock("@/features/remote-desktop/guacamole-api", async (original) => ({
  ...(await original<object>()),
  getRemoteDesktopStatus: async () => ({ enabled: true }),
  getGuacamoleTokenFromHost: state.token,
}));
vi.mock("@/features/remote-desktop/GuacamoleDisplay.tsx", () => ({
  GuacamoleDisplay: React.forwardRef(function Display(
    {
      onConnect,
      onDropFiles,
      onDropUnavailable,
    }: {
      onConnect: () => void;
      onDropFiles: (files: File[]) => void;
      onDropUnavailable: () => void;
    },
    ref,
  ) {
    React.useImperativeHandle(ref, () => ({
      uploadFile: state.upload,
      disconnect: () => {},
      isConnected: () => true,
    }));
    return (
      <div data-testid="display">
        <button onClick={onConnect}>Connected</button>
        <button onClick={() => onDropFiles([new File(["x"], "a.txt")])}>
          Drop
        </button>
        <button onClick={onDropUnavailable}>Drop nowhere</button>
      </div>
    );
  }),
}));
vi.mock("@/features/remote-desktop/GuacamoleToolbar.tsx", () => ({
  GuacamoleToolbar: () => <span data-testid="toolbar" />,
}));

beforeEach(() => {
  vi.clearAllMocks();
  state.settings = { enableRdp: true };
  state.token.mockResolvedValue({ token: "test-token" });
  state.upload.mockResolvedValue(undefined);
});
afterEach(cleanup);

async function connect() {
  render(<GuacamoleApp hostId="1" protocol="rdp" />);
  fireEvent.click(await screen.findByText("Connected"));
}

describe("access refused", () => {
  it("offers the request tab for this host", async () => {
    state.token.mockRejectedValue(
      Object.assign(new Error("Not allowed"), {
        code: "access-denied",
        requestTab: "access-requests",
      }),
    );
    render(<GuacamoleApp hostId="1" protocol="rdp" />);
    fireEvent.click(await screen.findByText("remoteDesktop.requestAccess"));
    expect(state.openTab).toHaveBeenCalledWith("access-requests", {
      data: { hostId: 1 },
    });
  });
});

describe("files dropped on the screen", () => {
  it("uploads each file into the drive", async () => {
    await connect();
    fireEvent.click(screen.getByText("Drop"));
    await waitFor(() =>
      expect(state.success).toHaveBeenCalledWith(
        "remoteDesktop.files.uploaded",
      ),
    );
    expect(state.upload).toHaveBeenCalledTimes(1);
  });

  it("says when an upload failed", async () => {
    state.upload.mockRejectedValue(new Error("boom"));
    await connect();
    fireEvent.click(screen.getByText("Drop"));
    await waitFor(() => expect(state.error).toHaveBeenCalledTimes(1));
    expect(state.success).not.toHaveBeenCalled();
  });

  it("says why nothing can be dropped", async () => {
    await connect();
    fireEvent.click(screen.getByText("Drop nowhere"));
    expect(state.error).toHaveBeenCalledWith(
      "remoteDesktop.files.driveUnavailable",
    );
  });
});

describe("the toolbar position", () => {
  it.each(["top", "bottom"] as const)(
    "draws it at the %s",
    async (position) => {
      state.settings.toolbarPosition = position;
      await connect();
      const toolbar = screen.getByTestId("toolbar");
      const display = screen.getByTestId("display");
      const order = toolbar.compareDocumentPosition(display);
      expect(Boolean(order & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
        position === "top",
      );
    },
  );

  it("is left out when the host hides it", async () => {
    state.settings.enableToolbar = false;
    await connect();
    expect(screen.queryByTestId("toolbar")).toBeNull();
  });
});
