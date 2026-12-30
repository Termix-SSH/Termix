import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const h = vi.hoisted(() => ({
  t: (key: string, options?: { provider?: string }) =>
    options?.provider ? `${key}:${options.provider}` : key,
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: h.t }),
}));

import { OpksshOverlay } from "@/features/opkssh/OpksshOverlay";

afterEach(() => {
  vi.useRealTimers();
});

type Message = { type: string; [key: string]: unknown };

function overlayProps() {
  let listener: (message: Message) => void = () => {};
  const unsubscribe = vi.fn();
  const props = {
    host: { id: 7, authType: "opkssh" },
    subscribe: vi.fn((next: typeof listener) => {
      listener = next;
      return unsubscribe;
    }),
    holdConnectTimeout: vi.fn(),
    fail: vi.fn(),
    disconnect: vi.fn(),
    send: vi.fn(),
    connectPayload: vi.fn(() => ({ hostId: 7, cols: 80, rows: 24 })),
  };
  const emit = (message: Message) => act(() => listener(message));
  return { props, emit, unsubscribe };
}

describe("OpksshOverlay", () => {
  it("unsubscribes when it goes away", () => {
    const { props, unsubscribe } = overlayProps();
    const { unmount } = render(<OpksshOverlay {...props} />);
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("starts the sign-in once, then reports a second request as a failure", () => {
    const { props, emit } = overlayProps();
    render(<OpksshOverlay {...props} />);
    emit({ type: "opkssh_auth_required", hostId: 7 });
    expect(props.send).toHaveBeenCalledWith("opkssh_start_auth", { hostId: 7 });
    expect(props.holdConnectTimeout).toHaveBeenCalledWith(true);

    emit({ type: "opkssh_auth_required", hostId: 7 });
    expect(props.fail).toHaveBeenCalledWith("errors.authFailed");
    expect(props.holdConnectTimeout).toHaveBeenLastCalledWith(false);
  });

  it("skips a message the terminal replays after a resubscribe", () => {
    const { props, emit } = overlayProps();
    render(<OpksshOverlay {...props} />);
    emit({ type: "opkssh_auth_required", hostId: 7, seq: 1 });
    emit({ type: "opkssh_auth_required", hostId: 7, seq: 1 });
    expect(props.send).toHaveBeenCalledTimes(1);
    expect(props.fail).not.toHaveBeenCalled();
  });

  it("opens the provider, waits, and reconnects once signed in", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const { props, emit } = overlayProps();
    render(<OpksshOverlay {...props} />);
    emit({ type: "opkssh_auth_required", hostId: 7 });
    emit({
      type: "opkssh_status",
      stage: "chooser",
      requestId: "req-1",
      url: "https://termix.test/plugin-api/opkssh/chooser/req-1",
      providers: [{ alias: "google", issuer: "accounts.google.com" }],
    });
    expect(screen.getByText("dialog.title")).toBeTruthy();
    fireEvent.click(screen.getByText("dialog.signInWith:Google"));
    expect(open).toHaveBeenCalledWith(
      "https://termix.test/plugin-api/opkssh/chooser/req-1/select?op=google",
      "_blank",
      "noopener,noreferrer",
    );
    expect(screen.getByText("dialog.waiting")).toBeTruthy();
    emit({ type: "opkssh_status", stage: "authenticating" });
    expect(screen.getByText("dialog.authenticating")).toBeTruthy();

    emit({ type: "opkssh_completed", requestId: "req-1" });
    expect(props.send).toHaveBeenCalledWith("opkssh_auth_completed", {
      hostId: 7,
      cols: 80,
      rows: 24,
    });
    expect(screen.queryByText("dialog.title")).toBeNull();
    emit({ type: "connected" });
    expect(props.holdConnectTimeout).toHaveBeenLastCalledWith(false);
    open.mockRestore();
  });

  it("opens the sign-in page when there is no provider list, and cancels", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const { props, emit } = overlayProps();
    render(<OpksshOverlay {...props} />);
    emit({ type: "opkssh_auth_required", hostId: 7 });
    emit({
      type: "opkssh_status",
      stage: "chooser",
      requestId: "req-2",
      url: "https://termix.test/plugin-api/opkssh/chooser/req-2/login",
    });
    fireEvent.click(screen.getByText("dialog.openBrowser"));
    expect(open).toHaveBeenCalledWith(
      "https://termix.test/plugin-api/opkssh/chooser/req-2/login",
      "_blank",
      "noopener,noreferrer",
    );
    fireEvent.click(screen.getByText("common.cancel"));
    expect(props.send).toHaveBeenCalledWith("opkssh_cancel", {
      requestId: "req-2",
    });
    expect(screen.queryByText("dialog.title")).toBeNull();
    open.mockRestore();
  });

  it("opens the provider again when the browser blocked the window", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const { props, emit } = overlayProps();
    render(<OpksshOverlay {...props} />);
    emit({
      type: "opkssh_status",
      stage: "chooser",
      requestId: "r",
      url: "https://termix.test/chooser/r",
      providers: [{ alias: "google", issuer: "https://google.test" }],
    });
    fireEvent.click(screen.getByText("dialog.signInWith:Google"));
    fireEvent.click(screen.getByText("dialog.openBrowser"));
    expect(open.mock.calls.map(([url]) => url)).toEqual([
      "https://termix.test/chooser/r/select?op=google",
      "https://termix.test/chooser/r/select?op=google",
    ]);
    open.mockRestore();
  });

  it("asks again after a sign-in that failed", () => {
    const { props, emit } = overlayProps();
    render(<OpksshOverlay {...props} />);
    for (const type of ["opkssh_error", "opkssh_timeout"]) {
      emit({ type: "opkssh_auth_required", hostId: 7 });
      emit({ type, requestId: "", error: "bad issuer" });
      fireEvent.click(screen.getByText("common.close"));
    }
    emit({ type: "opkssh_auth_required", hostId: 7 });
    expect(props.send).toHaveBeenCalledTimes(3);
    expect(props.fail).not.toHaveBeenCalled();
  });

  it("disconnects when the sign-in takes too long", () => {
    vi.useFakeTimers();
    const { props, emit } = overlayProps();
    render(<OpksshOverlay {...props} />);
    emit({ type: "opkssh_auth_required", hostId: 7 });
    emit({ type: "opkssh_status", stage: "chooser", requestId: "r", url: "" });
    act(() => vi.advanceTimersByTime(5 * 60 * 1000 + 15_000));
    expect(props.disconnect).toHaveBeenCalled();
  });

  it("shows config errors, sign-in errors and timeouts", () => {
    const { props, emit } = overlayProps();
    render(<OpksshOverlay {...props} />);
    emit({
      type: "opkssh_config_error",
      requestId: "",
      error: "OPKSSH configuration not found.",
    });
    expect(screen.getByText("OPKSSH configuration not found.")).toBeTruthy();
    emit({ type: "opkssh_error", requestId: "", error: "bad issuer" });
    expect(screen.getByText("bad issuer")).toBeTruthy();
    emit({ type: "opkssh_timeout", requestId: "" });
    expect(screen.getByText("errors.timeout")).toBeTruthy();
    fireEvent.click(screen.getByText("common.close"));
    expect(screen.queryByText("errors.timeout")).toBeNull();
    emit({ type: "session_closed" });
  });
});
