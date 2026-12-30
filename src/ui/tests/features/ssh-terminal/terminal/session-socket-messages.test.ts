import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  toast: { warning: vi.fn(), info: vi.fn() },
  invokeAction: vi.fn(async (): Promise<unknown> => "uptime"),
  patchOpenTab: vi.fn(async () => {}),
  reportPasswordPrompt: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  invokeAction: mocks.invokeAction,
  patchOpenTab: mocks.patchOpenTab,
}));
vi.mock(
  "../../../../features/ssh-terminal/terminal-tools/broadcast/broadcast-store",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    reportPasswordPrompt: mocks.reportPasswordPrompt,
  }),
);

import { fixture } from "./session-fixture";
import { submitMfa } from "../../../../features/ssh-terminal/terminal/session/prompt-actions";
import {
  clearBrowserCheck,
  clearBrowserSignIn,
  dismissMfaPrompt,
} from "../../../../features/ssh-terminal/terminal/session/login-prompts";
import { BROWSER_CHECK_TIMEOUT_MS } from "../../../../features/ssh-terminal/terminal/session/login-messages";
import { handleSocketMessage } from "../../../../features/ssh-terminal/terminal/session/socket-messages";

function setup(host = {}) {
  const f = fixture(host);
  const s = f.session;
  vi.spyOn(s, "attemptReconnection").mockImplementation(() => {});
  vi.spyOn(s, "endSession").mockImplementation(() => {});
  vi.spyOn(s, "logTerminalActivity").mockImplementation(async () => {});
  return f;
}

beforeEach(() => {
  for (const fn of [
    mocks.toast.warning,
    mocks.toast.info,
    mocks.invokeAction,
    mocks.patchOpenTab,
    mocks.reportPasswordPrompt,
  ])
    fn.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("data", () => {
  it("writes output, tracks the password prompt and tells listeners", () => {
    const f = setup();
    const s = f.session;
    s.props = { ...s.props, sessionTabId: "tab-1" };
    const write = vi.spyOn(f.term, "write");
    const listener = vi.fn();
    s.outputListeners.add(listener);
    f.message("data", { data: "\x1b[1m[sudo] password for ada:\x1b[0m " });
    expect(listener).toHaveBeenCalled();
    expect(write).toHaveBeenCalled();
    expect(s.passwordInput).toBe(true);
    expect(mocks.reportPasswordPrompt).toHaveBeenCalledWith("tab-1", true);
    f.message("data", { data: 42 });
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("skips output without a terminal", () => {
    const f = setup();
    f.session.term = null;
    expect(() => f.message("data", { data: "x" })).not.toThrow();
  });

  it("feeds zmodem data and ignores other zdata", () => {
    const f = setup();
    const feed = vi
      .spyOn(f.session.zmodem, "feed")
      .mockImplementation(() => {});
    f.message("zdata", { data: "abc" });
    f.message("zdata", { data: 5 });
    expect(feed).toHaveBeenCalledTimes(1);
  });
});

describe("errors", () => {
  it("retries a network error while keeping the scrollback", () => {
    const f = setup();
    const s = f.session;
    s.keepScrollback = true;
    f.message("error", { message: "Connection timeout" });
    expect(s.attemptReconnection).toHaveBeenCalled();
    expect(s.state.connectionError).toBeNull();
  });

  it("shows a network error otherwise", () => {
    const f = setup();
    const clear = vi.spyOn(f.term, "clear");
    f.message("error", { message: "network unreachable" });
    expect(f.session.state.connectionError).toBe("network unreachable");
    expect(clear).toHaveBeenCalled();
  });

  it("stops on a bad password", () => {
    for (const message of [
      "Auth failed",
      "Permission denied",
      "Invalid password",
      "invalid key",
      "Incorrect password",
    ]) {
      const f = setup();
      f.message("error", { message });
      expect(f.session.shouldNotReconnect).toBe(true);
      expect(f.socket.close).toHaveBeenCalled();
    }
  });

  it("shows anything else with a default", () => {
    const f = setup();
    f.message("error", { message: "boom" });
    expect(f.session.state.connectionError).toBe("boom");
    f.message("error", {});
    expect(f.session.state.connectionError).toBe("terminal.unknownError");
  });

  it("asks for access", () => {
    const f = setup();
    f.message("access_required", {
      message: "need access",
      requestTab: "requests",
      requestKind: "verify",
    });
    expect(f.session.state.accessRequestTab).toBe("requests");
    expect(f.session.state.accessRequestVerify).toBe(true);
    expect(f.socket.close).toHaveBeenCalled();
    const g = setup();
    g.message("access_required", {});
    expect(g.session.state.accessRequestTab).toBeNull();
    expect(g.session.state.connectionError).toBe("terminal.unknownError");
  });
});

describe("connected", () => {
  it("marks the session up and runs the startup steps", async () => {
    vi.useFakeTimers();
    const f = setup({
      id: 4,
      sshOptions: {
        environmentVariables: [
          { key: "A", value: "1" },
          { key: "", value: "skip" },
        ],
      },
    });
    const s = f.session;
    s.env.config = { ...s.env.config, autoMosh: true, moshCommand: "mosh x" };
    s.keepScrollback = true;
    s.reconnectAttempts = 2;
    f.message("connected", { newSession: true });
    expect(s.state.isConnected).toBe(true);
    expect(s.keepScrollback).toBe(false);
    await vi.advanceTimersByTimeAsync(150);
    const sent = f.socket.send.mock.calls.map((c) => JSON.parse(c[0]).data);
    expect(sent).toEqual(['export A="1"\n', "uptime\n", "mosh x\n"]);
  });

  it("says reconnected after retries and skips post connect on a reused shell", async () => {
    vi.useFakeTimers();
    const f = setup();
    f.session.reconnectAttempts = 1;
    f.message("connected", {});
    expect(f.session.env.addLog).toHaveBeenCalledWith(
      expect.objectContaining({ message: "terminal.reconnected" }),
    );
  });

  it("keeps going when the startup action fails or the socket closed", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = setup();
    mocks.invokeAction.mockRejectedValueOnce(Error("off"));
    f.message("connected", { newSession: true });
    await vi.advanceTimersByTimeAsync(150);
    expect(warn).toHaveBeenCalled();
    expect(f.socket.send).not.toHaveBeenCalled();

    const g = setup();
    mocks.invokeAction.mockResolvedValueOnce(undefined);
    g.socket.readyState = 3;
    g.session.env.config = { ...g.session.env.config, autoMosh: true };
    g.message("connected", { newSession: true });
    await vi.advanceTimersByTimeAsync(150);
    expect(g.socket.send).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("disconnected", () => {
  it("ends a graceful close", () => {
    const f = setup();
    f.message("disconnected", { graceful: true });
    expect(f.session.endSession).toHaveBeenCalled();
    f.message("session_ended");
    expect(f.session.endSession).toHaveBeenCalledTimes(2);
  });

  it("reconnects by itself when turned on", () => {
    const f = setup();
    const s = f.session;
    s.env.config = { ...s.env.config, autoReconnect: true };
    s.wasConnected = true;
    f.message("disconnected", {});
    expect(s.attemptReconnection).toHaveBeenCalled();
    expect(s.keepScrollback).toBe(true);
  });

  it("shows the disconnected bar otherwise", () => {
    const f = setup();
    f.session.env.config = { ...f.session.env.config, autoReconnect: false };
    f.session.wasConnected = true;
    f.message("disconnected", {});
    expect(f.session.state.showDisconnected).toBe(true);
  });

  it("explains a rejected connection once", () => {
    const f = setup();
    f.message("disconnected", {});
    expect(f.session.state.connectionError).toBe("terminal.connectionRejected");
    f.message("disconnected", { message: "later" });
    expect(f.session.state.connectionError).toBe("terminal.connectionRejected");
    const g = setup();
    g.message("disconnected", { message: "nope" });
    expect(g.session.state.connectionError).toBe("nope");
  });
});

describe("sign in prompts", () => {
  it("shows totp, password, push and menu prompts with timeouts", () => {
    vi.useFakeTimers();
    const f = setup();
    const s = f.session;
    f.message("totp_required", {});
    expect(s.state.mfa).toMatchObject({
      prompt: "terminal.totpCodeLabel",
      mode: "totp",
    });
    s.set({ mfa: { ...s.state.mfa!, waiting: true } });
    f.message("totp_retry");
    expect(s.state.mfa?.waiting).toBe(false);
    f.message("password_required", {});
    expect(s.state.mfa).toMatchObject({
      prompt: "common.password",
      mode: "password",
    });
    f.message("password_required", { prompt: "Choose:", echo: true });
    expect(s.state.mfa?.mode).toBe("menu");
    f.message("password_required", { prompt: "Push notification sent" });
    expect(s.state.mfa?.mode).toBe("push");
    f.message("password_required", { prompt: "x", isPush: false });
    expect(s.state.mfa?.mode).toBe("password");
    vi.advanceTimersByTime(180001);
    expect(s.state.mfa).toBeNull();
    expect(f.socket.close).toHaveBeenCalled();
  });

  it("asks again after a wrong code, with a new time limit", () => {
    vi.useFakeTimers();
    const f = setup();
    const s = f.session;
    f.message("totp_required", { prompt: "Code:" });
    expect(s.state.mfa?.retry).toBe(false);
    vi.advanceTimersByTime(170000);
    submitMfa(s, "000000");
    expect(s.state.mfa).toBeNull();
    f.message("totp_retry", { prompt: "Code:" });
    expect(s.state.mfa).toEqual({
      prompt: "Code:",
      mode: "totp",
      isPassword: false,
      waiting: false,
      retry: true,
    });
    vi.advanceTimersByTime(170000);
    expect(f.socket.close).not.toHaveBeenCalled();
    submitMfa(s, "123456");
    expect(f.socket.send).toHaveBeenLastCalledWith(
      JSON.stringify({ type: "totp_response", data: { code: "123456" } }),
    );
  });

  it("closes open questions when the login fails or goes through", () => {
    for (const end of ["error", "connected"]) {
      const f = setup();
      f.message("opkssh_auth_required", { kind: "browser" });
      f.message("host_key_changed", { data: {} });
      f.message("password_required", { prompt: "Password:" });
      f.message(end, { message: "failed" });
      expect(f.session.state).toMatchObject({
        browserSignIn: null,
        hostKey: null,
        mfa: null,
      });
      expect(f.session.browserSignInTimer).toBeNull();
    }
  });

  it("ignores message types that are names on every object", () => {
    const f = setup();
    expect(() => f.message("constructor")).not.toThrow();
    expect(() => f.message("toString")).not.toThrow();
  });

  it("dismisses the prompt", () => {
    const f = setup();
    f.message("totp_required", { prompt: "Code" });
    dismissMfaPrompt(f.session);
    expect(f.session.state.mfa).toBeNull();
    dismissMfaPrompt(f.session);
  });

  it("shows a browser sign in and times it out", () => {
    vi.useFakeTimers();
    const f = setup();
    const s = f.session;
    f.message("opkssh_auth_required", {
      kind: "browser",
      label: "OpenID",
      url: "https://x",
      securityKey: "k",
    });
    expect(s.state.browserSignIn).toEqual({
      id: "opkssh",
      label: "OpenID",
      url: "https://x",
      code: "k",
    });
    f.message("opkssh_auth_required", { kind: "browser" });
    expect(s.state.browserSignIn).toEqual({
      id: "opkssh",
      label: "",
      url: "",
      code: "",
    });
    vi.advanceTimersByTime(300001);
    expect(s.state.browserSignIn).toBeNull();
    expect(f.socket.close).toHaveBeenCalled();
    f.message("opkssh_auth_required", { kind: "browser" });
    clearBrowserSignIn(s);
    expect(s.state.browserSignIn).toBeNull();
    clearBrowserSignIn(s);
    f.message("other_auth_required", {});
    expect(s.state.browserSignIn).toBeNull();
  });

  it("shows a check mode banner with the login link until it completes", () => {
    const f = setup();
    const s = f.session;
    const clear = vi.spyOn(s, "clearConnectTimer");
    const url = "https://login.tailscale.com/a/abc123";
    f.message("tailscale_check_required", {
      hostId: 9,
      url,
      message: `To authenticate, visit:\n${url}`,
    });
    expect(s.state.browserCheck).toEqual({
      type: "tailscale",
      url,
      message: `To authenticate, visit:\n${url}`,
      waiting: false,
    });
    // The connect timeout is held while the banner is up.
    expect(clear).toHaveBeenCalled();
    f.message("other_check_completed", {});
    expect(s.state.browserCheck).not.toBeNull();
    f.message("tailscale_check_completed", { hostId: 9 });
    expect(s.state.browserCheck).toBeNull();
    expect(s.browserCheckTimer).toBeNull();
  });

  it("keeps the waiting state on a repeat and drops unsafe links", () => {
    const f = setup();
    const s = f.session;
    f.message("tailscale_check_required", { url: "https://x.example/a" });
    s.set({ browserCheck: { ...s.state.browserCheck!, waiting: true } });
    f.message("tailscale_check_required", { url: "javascript:alert(1)" });
    expect(s.state.browserCheck).toEqual({
      type: "tailscale",
      url: "",
      message: "",
      waiting: true,
    });
    f.message("_check_required", {});
    expect(s.state.browserCheck?.type).toBe("tailscale");
  });

  it("clears the banner when the connection ends or fails", () => {
    const f = setup();
    const s = f.session;
    for (const [type, extra] of [
      ["connected", {}],
      ["error", { message: "boom" }],
      ["disconnected", {}],
    ] as const) {
      f.message("tailscale_check_required", { url: "https://x.example/a" });
      f.message(type, extra);
      expect(s.state.browserCheck).toBeNull();
    }
    clearBrowserCheck(s);
    expect(s.state.browserCheck).toBeNull();
  });

  it("gives up after the check timeout", () => {
    vi.useFakeTimers();
    const f = setup();
    const s = f.session;
    f.message("tailscale_check_required", { url: "https://x.example/a" });
    vi.advanceTimersByTime(BROWSER_CHECK_TIMEOUT_MS + 1);
    expect(s.state.browserCheck).toBeNull();
    expect(s.state.connectionError).toBe("sshAuth.browserCheckTimeout");
    expect(s.shouldNotReconnect).toBe(true);
    expect(f.socket.close).toHaveBeenCalled();
  });

  it("asks for keys, passphrases and host keys", () => {
    const f = setup();
    const s = f.session;
    f.message("keyboard_interactive_available");
    expect(s.state.isConnecting).toBe(false);
    f.message("auth_method_not_available", { reason: "missing_secret" });
    expect(s.state.authDialog).toBe("required");
    f.message("auth_method_not_available", { reason: "x" });
    expect(s.state.authDialog).toBe("no_keyboard");
    f.message("passphrase_required");
    expect(s.state.passphrase).toBe(true);
    f.message("host_key_verification_required", { data: { a: 1 } });
    expect(s.state.hostKey).toEqual({ scenario: "new", data: { a: 1 } });
    f.message("host_key_changed", { data: { b: 2 } });
    expect(s.state.hostKey).toEqual({ scenario: "changed", data: { b: 2 } });
  });
});

describe("session messages", () => {
  it("answers pings and password fills", () => {
    const f = setup();
    const s = f.session;
    const waiter = vi.fn();
    s.delayWaiters.set(3, waiter);
    f.message("pong", { id: 3, sshMs: 12 });
    expect(waiter).toHaveBeenCalledWith(12);
    expect(s.pongReceived).toBe(true);
    s.delayWaiters.set(4, waiter);
    f.message("pong", { id: 4 });
    expect(waiter).toHaveBeenLastCalledWith(null);
    f.message("pong", { id: 99 });
    f.message("pong", {});
    const fill = vi.fn();
    s.fillWaiters.push(fill);
    f.message("fill_password_result", { ok: true });
    expect(fill).toHaveBeenCalledWith(true);
    f.message("fill_password_result", { ok: true });
  });

  it("applies the recording state", () => {
    const f = setup();
    f.message("recording", {});
    expect(f.session.state.recording?.active).toBe(true);
    f.message("recording", { active: false });
    expect(f.session.state.recording?.active).toBe(false);
    f.message("recording", { active: false, required: true, cutShort: "lost" });
    expect(f.session.state.recording).toEqual({
      active: false,
      required: true,
      cutShort: "lost",
    });
  });

  it("ends a session that has to be recorded and can't be, for good", () => {
    const f = setup();
    f.message("error", { code: "RECORDING_REQUIRED", message: "no" });
    expect(f.session.state.connectionError).toBe(
      "features.session-recording.live.refused",
    );
    expect(f.session.state.isConnecting).toBe(false);
    expect(f.session.shouldNotReconnect).toBe(true);
  });

  it("answers the working directory and opens files", () => {
    const onOpenFileManager = vi.fn();
    const onOpenFileInEditor = vi.fn();
    const f = setup();
    f.session.props = {
      ...f.session.props,
      onOpenFileManager,
      onOpenFileInEditor,
    };
    const waiter = vi.fn();
    f.session.cwdWaiters.push(waiter);
    f.message("cwd", { path: "/srv" });
    expect(waiter).toHaveBeenCalledWith("/srv");
    f.message("cwd", { path: "/etc" });
    expect(onOpenFileManager).toHaveBeenCalledWith("/etc");
    f.message("open_file_in_editor", { path: "/etc/hosts" });
    expect(onOpenFileInEditor).toHaveBeenCalledWith("/etc/hosts");
  });

  it("tracks the backend session for the saved tab", () => {
    const onSessionReady = vi.fn();
    const f = setup({ instanceId: "inst-1" });
    f.session.props = { ...f.session.props, onSessionReady };
    f.message("sessionCreated", { sessionId: "s1" });
    expect(f.session.sessionId).toBe("s1");
    expect(onSessionReady).toHaveBeenCalledWith("s1");
    expect(mocks.patchOpenTab).toHaveBeenCalledWith("inst-1", {
      backendSessionId: "s1",
    });
    f.message("sessionExpired");
    expect(f.session.sessionId).toBeNull();
    expect(f.session.wasSessionExpired).toBe(true);
    expect(mocks.patchOpenTab).toHaveBeenLastCalledWith("inst-1", {
      backendSessionId: null,
    });
    const g = setup();
    g.message("sessionCreated", { sessionId: "s2" });
    expect(mocks.patchOpenTab).toHaveBeenCalledTimes(2);
  });

  it("reattaches a session and learns its tmux session", () => {
    vi.useFakeTimers();
    const f = setup();
    const s = f.session;
    s.reconnectTimer = setTimeout(() => {}, 1000);
    f.message("sessionAttached", {
      tmuxSession: { name: "main", created: 5 },
    });
    expect(s.state.isConnected).toBe(true);
    expect(s.reconnectTimer).toBeNull();
    expect(s.tmuxReattach).toMatchObject({ name: "main" });
    f.message("sessionAttached", {});
    expect(s.tmuxReattach).toMatchObject({ name: "main" });
    f.message("sessionAttached", { tmuxSession: null });
    expect(s.tmuxReattach).toBeNull();
  });
});

describe("tmux", () => {
  it("keeps a full capture only for the matching request", () => {
    const f = setup();
    const s = f.session;
    s.captureRequest = { id: 2, selection: "sel" };
    f.message("tmux_capture", { requestId: 1, text: "x" });
    expect(s.captureRequest).not.toBeNull();
    f.message("tmux_capture", { requestId: 2, text: "all" });
    expect(s.fullCopy).toEqual({ selection: "sel", text: "all" });
    s.captureRequest = { id: 3, selection: "sel" };
    f.message("tmux_capture", { requestId: 3, text: "" });
    expect(s.fullCopy).toBeNull();
  });

  it("shows the picker, attaches, detaches and warns", () => {
    vi.useFakeTimers();
    const f = setup();
    const s = f.session;
    f.message("tmux_sessions_available", { sessions: [{ name: "a" }] });
    expect(s.state.tmuxPicker).toEqual([{ name: "a" }]);
    f.message("tmux_session_created", { sessionName: "", created: 1 });
    expect(s.tmuxSessionName).toBe("(active)");
    expect(s.env.addLog).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: "terminal.tmuxSessionCreated" }),
    );
    f.message("tmux_session_attached", { sessionName: "main" });
    expect(s.tmuxSessionName).toBe("main");
    expect(s.state.isTmuxAttached).toBe(true);
    f.message("tmux_detached");
    expect(s.tmuxSessionName).toBeNull();
    expect(mocks.toast.info).toHaveBeenCalled();
    f.message("tmux_unavailable");
    vi.advanceTimersByTime(600);
    expect(mocks.toast.warning).toHaveBeenCalledWith(
      "terminal.tmuxUnavailable",
      { duration: 8000 },
    );
  });

  it("logs connection steps", () => {
    const f = setup();
    f.message("connection_log", {
      data: { message: "step", details: "d" },
    });
    expect(f.session.env.addLog).toHaveBeenCalledWith({
      type: "info",
      stage: "auth",
      message: "step",
      details: "d",
    });
    f.message("connection_log", {
      data: { level: "warning", stage: "dns", message: "m" },
    });
    expect(f.session.env.addLog).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "warning", stage: "dns" }),
    );
    f.message("connection_log", {});
    expect(f.session.env.addLog).toHaveBeenCalledTimes(2);
  });

  it("passes the raw socket to the handler", () => {
    const f = setup();
    expect(() =>
      handleSocketMessage(f.session, { type: "unknown" }, f.ws, {
        drawn: vi.fn(),
        dispose: vi.fn(),
      } as never),
    ).not.toThrow();
  });
});

it("stops its own timer while the server wakes the host", () => {
  const { session, message } = setup();
  const clear = vi.spyOn(session, "clearConnectTimer");
  const wake = (waiting: boolean) =>
    message("connection_log", {
      data: { stage: "wake", message: "x", details: { waiting } },
    });
  session.set({ isConnected: false });
  wake(true);
  expect(clear).toHaveBeenCalled();
  expect(session.connectTimer).toBeNull();
  wake(false);
  expect(session.connectTimer).not.toBeNull();
  session.clearConnectTimer();
});

describe("connection_details", () => {
  it("hands the answer to whoever asked", () => {
    const f = setup();
    const waiter = vi.fn();
    f.session.detailsWaiters.set(1, waiter);
    f.message("connection_details", { id: 1, details: { id: "abc" } });
    f.session.detailsWaiters.set(2, waiter);
    f.message("connection_details", { id: 2 });
    f.message("connection_details", {});
    f.message("connection_details", { id: 3 });
    expect(waiter.mock.calls).toEqual([[{ id: "abc" }], [null]]);
    expect(f.session.detailsWaiters.size).toBe(0);
  });
});
