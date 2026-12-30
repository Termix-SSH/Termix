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

import { SshCertOverlay } from "@/features/vault/SshCertOverlay";
import { DIALOG_TIMEOUT_MS } from "@/ssh/dialogs/use-sign-in-overlay";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Message = { type: string; [key: string]: unknown };

function setup() {
  let listener: (message: Message) => void = () => {};
  const unsubscribe = vi.fn();
  const props = {
    subscribe: vi.fn((next: typeof listener) => {
      listener = next;
      return unsubscribe;
    }),
    holdConnectTimeout: vi.fn(),
    fail: vi.fn(),
    disconnect: vi.fn(),
    send: vi.fn(),
    connectPayload: vi.fn(() => ({ hostId: 7 })),
  };
  const emit = (message: Message) => act(() => listener(message));
  const view = render(<SshCertOverlay {...props} />);
  return { props, emit, view, unsubscribe };
}

describe("SshCertOverlay", () => {
  it("signs in with Vault or OpenBao and reconnects", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const { props, emit } = setup();
    emit({ type: "vault_auth_required", hostId: 7 });
    expect(props.send).toHaveBeenCalledWith("vault_start_auth", { hostId: 7 });
    emit({
      type: "vault_auth_url",
      url: "https://idp.test/auth",
      requestId: "r1",
      provider: "openbao",
    });
    expect(
      screen.getByText("dialog.providerTitle:profiles.providers.openbao"),
    ).toBeTruthy();
    fireEvent.click(screen.getByText("dialog.openBrowser"));
    expect(open).toHaveBeenCalledWith(
      "https://idp.test/auth",
      "_blank",
      "noopener,noreferrer",
    );
    // Again from the waiting dialog, for a browser that blocked the window.
    expect(screen.getByText("dialog.waiting")).toBeTruthy();
    fireEvent.click(screen.getByText("dialog.openBrowser"));
    expect(open).toHaveBeenCalledTimes(2);
    emit({ type: "vault_completed" });
    expect(props.send).toHaveBeenLastCalledWith("vault_auth_completed", {
      hostId: 7,
    });
    // Asked again for the same host: the certificate did not work.
    emit({ type: "vault_auth_required", hostId: 7 });
    expect(props.fail).toHaveBeenCalledWith("errors.authFailed");
  });

  it("runs the step-ca stages and cancels", () => {
    const { props, emit } = setup();
    emit({ type: "stepca_auth_required", hostId: 7 });
    expect(props.send).toHaveBeenCalledWith("stepca_start_auth", { hostId: 7 });
    emit({
      type: "stepca_status",
      stage: "chooser",
      url: "https://ca.test/auth",
      requestId: "r2",
    });
    expect(
      screen.getByText("dialog.providerTitle:profiles.providers.step-ca"),
    ).toBeTruthy();
    emit({ type: "stepca_status", stage: "authenticating" });
    expect(screen.getByText("dialog.authenticating")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(props.send).toHaveBeenLastCalledWith("stepca_cancel", {
      hostId: 7,
      requestId: "r2",
    });
    expect(props.holdConnectTimeout).toHaveBeenLastCalledWith(false);
  });

  it("shows server errors and timeouts", () => {
    const { emit } = setup();
    emit({ type: "stepca_config_error", error: "bad provisioner" });
    expect(screen.getByText("bad provisioner")).toBeTruthy();
    emit({ type: "stepca_timeout" });
    expect(screen.getByText("errors.timeout")).toBeTruthy();
    emit({ type: "vault_error" });
    expect(screen.getByText("dialog.failed")).toBeTruthy();
    emit({ type: "session_closed" });
    expect(screen.queryByText("dialog.failed")).toBeNull();
  });

  it("gives up when the sign-in takes too long", () => {
    vi.useFakeTimers();
    const { props, emit, view, unsubscribe } = setup();
    emit({ type: "vault_auth_url", url: "https://idp.test", requestId: "r" });
    act(() => vi.advanceTimersByTime(DIALOG_TIMEOUT_MS));
    expect(props.disconnect).toHaveBeenCalled();
    view.unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });
});
