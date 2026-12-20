import { afterEach, describe, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
afterEach(() => vi.useRealTimers());
import { onOpen } from "../../../../features/ssh-terminal/terminal/session/connection";
import { rememberTmuxSession } from "../../../../features/ssh-terminal/terminal/tmux-reattach";

describe("rememberTmuxSession", () => {
  it("keeps the name and creation time the backend sends", () => {
    expect(rememberTmuxSession(null, "termix-3-ab12", 200)).toEqual({
      name: "termix-3-ab12",
      created: 200,
    });
  });

  it("keeps the time of a session picked from the list", () => {
    const picked = { name: "build", created: 300 };
    expect(rememberTmuxSession(picked, "build", undefined)).toEqual(picked);
  });

  it("does not carry a time over to another session", () => {
    expect(
      rememberTmuxSession({ name: "build", created: 300 }, "main", undefined),
    ).toEqual({ name: "main" });
  });

  it("remembers nothing for a session without a name", () => {
    expect(rememberTmuxSession({ name: "build" }, "", 300)).toBe(null);
  });
});

function open(
  remembered: ReturnType<typeof rememberTmuxSession>,
  liveSessionId: string | null = null,
) {
  const { session, ws, socket } = fixture();
  session.sessionId = liveSessionId;
  session.tmuxReattach = remembered;
  onOpen(session, ws, 80, 24, session.props.hostConfig);
  session.clearTimers();
  return JSON.parse(socket.send.mock.calls[1][0]);
}
describe("a tab logging in again", () => {
  it("asks for the tmux session it was showing", () => {
    const request = open({ name: "termix-1-ab12", created: 200 });
    expect(request.type).toBe("connectToHost");
    expect(request.data.tmuxReattach).toEqual({
      name: "termix-1-ab12",
      created: 200,
    });
  });

  it("asks for none when it showed none", () => {
    expect(open(null).data).not.toHaveProperty("tmuxReattach");
  });

  it("leaves a live session alone", () => {
    const request = open({ name: "main", created: 100 }, "live-session");
    expect(request.type).toBe("attachSession");
    expect(request.data).not.toHaveProperty("tmuxReattach");
  });
});

function reattach(
  tmuxSession: unknown,
  remembered: ReturnType<typeof rememberTmuxSession> = null,
) {
  const { session, message } = fixture();
  session.tmuxReattach = remembered;
  message("sessionAttached", { tmuxSession });
  return session.tmuxReattach;
}
describe("a tab reattached to its live session", () => {
  it("learns the tmux session the server has for it", () => {
    expect(reattach({ name: "Fix the login page", created: 200 })).toEqual({
      name: "Fix the login page",
      created: 200,
    });
  });

  it("forgets a tmux session the server no longer shows", () => {
    expect(reattach(null, { name: "main", created: 100 })).toBe(null);
  });
});
