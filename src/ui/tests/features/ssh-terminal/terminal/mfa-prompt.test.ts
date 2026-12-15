import { afterEach, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
afterEach(() => vi.useRealTimers());

import {
  submitMfa,
  cancelMfa,
} from "../../../../features/ssh-terminal/terminal/session/prompt-actions";
it.each([
  ["Choose [1] Push, or [2] TOTP:", true, false, "menu"],
  ["Press enter to send Push", true, true, "push"],
  ["Choose [1] Push, or [2] TOTP:", true, undefined, "menu"],
  ["Press enter to send Push", true, undefined, "push"],
  ["Password:", false, undefined, "password"],
] as const)(
  "uses the challenge mode and timeout for %s",
  (prompt, echo, isPush, mode) => {
    vi.useFakeTimers();
    const { session, message, socket } = fixture();
    message("password_required", { prompt, echo, isPush });
    expect(session.state.mfa?.mode).toBe(mode);
    submitMfa(session, "");
    if (mode === "push") {
      expect(socket.send).toHaveBeenCalledWith(
        JSON.stringify({ type: "password_response", data: { code: "" } }),
      );
      expect(session.state.mfa?.waiting).toBe(true);
    } else {
      expect(socket.send).not.toHaveBeenCalled();
    }
    const timeout = mode === "push" ? 300000 : 180000;
    vi.advanceTimersByTime(timeout - 1);
    expect(socket.close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(socket.close).toHaveBeenCalledOnce();
  },
);
it.each(["submit", "cancel", "connected", "error"])(
  "clears the challenge on %s",
  (action) => {
    vi.useFakeTimers();
    const { session, message, socket, close } = fixture();
    message("password_required", { prompt: "Choice", echo: true });
    if (action === "submit") {
      submitMfa(session, "1");
      expect(socket.send).toHaveBeenCalledWith(
        JSON.stringify({ type: "password_response", data: { code: "1" } }),
      );
    } else if (action === "cancel") {
      cancelMfa(session);
      expect(close).toHaveBeenCalledOnce();
    } else message(action, { message: "failed" });
    expect(session.state.mfa).toBeNull();
    expect(session.mfaTimer).toBeNull();
  },
);
