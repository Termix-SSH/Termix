import { describe, expect, it, vi } from "vitest";
import { onConnectionError } from "../../../features/ssh-terminal/connect-events.js";
import type {
  ConnectAttempt,
  TerminalConnection,
} from "../../../features/ssh-terminal/terminal-connection.js";

function fakes(conn: { connect: () => void }) {
  const c = {
    attempt: null,
    question: null,
    ws: { send: vi.fn() },
    sshLogger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
    userId: "u",
  } as unknown as TerminalConnection;
  const a = {
    id: 1,
    conn,
    ended: false,
    prompts: { asked: false },
    sendLog: vi.fn(),
    resolvedCredentials: {},
    connectConfig: {},
    authRetries: 0,
    onConnectionTimeout: vi.fn(),
    prepared: {
      onAuthFailed: () => ({
        status: "retry",
        message: "Trying again",
        patch: {},
      }),
    },
  } as unknown as ConnectAttempt;
  c.attempt = a;
  return { c, a };
}

describe("an auth retry", () => {
  it("connects again on the same client", async () => {
    const client = { connect: vi.fn() };
    const { c, a } = fakes(client);

    await onConnectionError(c, a, new Error("All methods failed"));

    expect(client.connect).toHaveBeenCalledWith(a.connectConfig);
    clearTimeout(a.connectionTimeout);
  });

  it("is dropped when the tab closed while the provider decided", async () => {
    const client = { connect: vi.fn() };
    const { c, a } = fakes(client);

    const decided = onConnectionError(c, a, new Error("All methods failed"));
    c.attempt = null;
    await decided;
    expect(client.connect).not.toHaveBeenCalled();
    expect(a.authRetries).toBe(0);
  });
});
