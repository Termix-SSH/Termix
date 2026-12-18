import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, () => void>();
  return {
    listeners,
    getUserInfo: vi.fn(),
    getSSHHosts: vi.fn(),
    electron: false,
    autoSession: vi.fn(),
    failure: vi.fn(async () => null as unknown),
    monitor: {
      on: (name: string, fn: () => void) => listeners.set(name, fn),
      off: (name: string) => listeners.delete(name),
    },
  };
});

vi.mock("@/main-axios.ts", () => ({
  getUserInfo: mocks.getUserInfo,
  getSSHHosts: mocks.getSSHHosts,
  isElectron: () => mocks.electron,
  requestDesktopAutoSession: mocks.autoSession,
}));
vi.mock("@/lib/db-health-monitor.ts", () => ({
  dbHealthMonitor: mocks.monitor,
}));
vi.mock("@/lib/embedded-server-status.ts", () => ({
  getEmbeddedServerFailure: mocks.failure,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/TabContext.tsx", () => ({
  TabProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/auth/LoginPage.tsx", () => ({
  LoginPage: () => <div>login form</div>,
}));
vi.mock("@/components/sonner.tsx", () => ({ Toaster: () => null }));
vi.mock("@/components/connection/ConnectionScreen.tsx", () => ({
  ConnectionScreen: ({ message }: { message: string }) => (
    <div>connecting {message}</div>
  ),
}));

import { FullScreenAppWrapper } from "@/components/FullScreenAppWrapper";

function show(hostId?: string) {
  return render(
    <FullScreenAppWrapper hostId={hostId}>
      {(host, phase) => (
        <div>
          phase:{phase} host:{host?.name ?? "none"}
        </div>
      )}
    </FullScreenAppWrapper>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.electron = false;
  mocks.getSSHHosts.mockResolvedValue([{ id: 7, name: "box" }]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("full screen app wrapper", () => {
  it("loads the host once signed in, and goes back to login on expiry", async () => {
    mocks.getUserInfo.mockResolvedValue({ id: "u" });
    show("7");
    expect(screen.getByText("connecting common.loading")).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByText("phase:ready host:box")).toBeTruthy(),
    );
    act(() => mocks.listeners.get("session-expired")?.());
    expect(screen.getByText("login form")).toBeTruthy();
  });

  it("says when the host is gone and still renders without a host id", async () => {
    mocks.getUserInfo.mockResolvedValue({ id: "u" });
    show("99");
    await waitFor(() =>
      expect(screen.getByText("phase:not-found host:none")).toBeTruthy(),
    );
    cleanup();
    mocks.getSSHHosts.mockRejectedValueOnce(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    show("7");
    await waitFor(() =>
      expect(screen.getByText("phase:not-found host:none")).toBeTruthy(),
    );
    cleanup();
    show();
    await waitFor(() =>
      expect(screen.getByText("phase:ready host:none")).toBeTruthy(),
    );
  });

  it("shows the login form on the web after ten failed checks", async () => {
    vi.useFakeTimers();
    mocks.getUserInfo.mockRejectedValue(new Error("401"));
    show("7");
    for (let i = 0; i < 11; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
    }
    expect(screen.getByText("login form")).toBeTruthy();
    expect(mocks.getUserInfo).toHaveBeenCalledTimes(11);
  });

  it("uses the desktop auto session and its answers", async () => {
    mocks.electron = true;
    mocks.getUserInfo.mockResolvedValue(null);
    mocks.autoSession.mockResolvedValueOnce({ kind: "success" });
    show("7");
    await waitFor(() =>
      expect(screen.getByText("phase:ready host:box")).toBeTruthy(),
    );
    cleanup();

    mocks.autoSession.mockResolvedValueOnce({ kind: "declined" });
    show("7");
    await waitFor(() => expect(screen.getByText("login form")).toBeTruthy());
    cleanup();

    mocks.autoSession.mockResolvedValueOnce({ kind: "retry" });
    mocks.failure.mockResolvedValueOnce({ reason: "port" });
    show("7");
    await waitFor(() => expect(screen.getByText("login form")).toBeTruthy());
    cleanup();

    vi.useFakeTimers();
    mocks.autoSession
      .mockResolvedValueOnce({ kind: "retry" })
      .mockResolvedValueOnce({ kind: "success" });
    show("7");
    for (let i = 0; i < 4 && mocks.autoSession.mock.calls.length < 5; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
    }
    expect(mocks.autoSession).toHaveBeenCalledTimes(5);
    vi.useRealTimers();
    await waitFor(() =>
      expect(screen.getByText("phase:ready host:box")).toBeTruthy(),
    );
  });
});
