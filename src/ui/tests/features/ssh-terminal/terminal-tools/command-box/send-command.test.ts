import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resetBroadcastStore,
  setBroadcastMembers,
  setBroadcastPaused,
} from "../../../../../features/ssh-terminal/terminal-tools/broadcast/broadcast-store";
import { sendCommand } from "../../../../../features/ssh-terminal/terminal-tools/command-box/send-command";
import { registerSession } from "../../../../../features/ssh-terminal/session-registry";
import type { TerminalHandle } from "../../../../../features/ssh-terminal/terminal/terminal-types";

const disposers: Array<() => void> = [];

afterEach(() => {
  resetBroadcastStore();
  for (const dispose of disposers.splice(0)) dispose();
});

function open(
  id: string,
  { password = false, connected = true, bracketed = true } = {},
) {
  const injectInput = vi.fn();
  const handle = {
    isConnected: () => connected,
    isAtPasswordPrompt: () => password,
    getInputModes: () => ({
      applicationCursor: false,
      bracketedPaste: bracketed,
      backspace: "normal",
    }),
    injectInput,
  } as unknown as TerminalHandle;
  disposers.push(registerSession({ id, hostId: 1 }, handle));
  return { handle, injectInput };
}

const PASTED = "\x1b[200~cd /tmp\rls\x1b[201~\r";

describe("the command box's send", () => {
  it("sends several lines to one terminal as one paste", async () => {
    const one = open("a");
    const result = await sendCommand("a", one.handle, "cd /tmp\nls\n", true);
    expect(result).toEqual({ sent: 1, skipped: 0, secret: false });
    expect(one.injectInput).toHaveBeenCalledWith(PASTED);
  });

  it("types line by line where the shell takes no pastes", async () => {
    const one = open("a", { bracketed: false });
    await sendCommand(undefined, one.handle, "a\nb", false);
    expect(one.injectInput).toHaveBeenCalledWith("a\rb");
  });

  it("says nothing was sent while the terminal is not connected", async () => {
    const one = open("a", { connected: false });
    const result = await sendCommand("a", one.handle, "ls", true);
    expect(result).toMatchObject({ sent: 0, skipped: 1 });
    expect(one.injectInput).not.toHaveBeenCalled();
  });

  it("sends to the whole group from a member", async () => {
    const one = open("a");
    const two = open("b");
    setBroadcastMembers(["a", "b"]);
    const result = await sendCommand("a", one.handle, "cd /tmp\nls", true);
    expect(result).toEqual({ sent: 2, skipped: 0, secret: false });
    expect(one.injectInput).toHaveBeenCalledWith(PASTED);
    expect(two.injectInput).toHaveBeenCalledWith(PASTED);
  });

  it("leaves other groups alone from a terminal outside one", async () => {
    const one = open("a");
    const two = open("b");
    setBroadcastMembers(["b"]);
    await sendCommand("a", one.handle, "ls", true);
    expect(two.injectInput).not.toHaveBeenCalled();
  });

  it("stays on this terminal while the group is paused", async () => {
    const one = open("a");
    const two = open("b");
    setBroadcastMembers(["a", "b"]);
    setBroadcastPaused(true);
    await sendCommand("a", one.handle, "ls", true);
    expect(one.injectInput).toHaveBeenCalled();
    expect(two.injectInput).not.toHaveBeenCalled();
  });

  it("keeps a password on this terminal and marks it secret", async () => {
    const one = open("a", { password: true, bracketed: false });
    const two = open("b");
    setBroadcastMembers(["a", "b"]);
    const result = await sendCommand("a", one.handle, "hunter2", true);
    expect(result).toEqual({ sent: 1, skipped: 0, secret: true });
    expect(one.injectInput).toHaveBeenCalledWith("hunter2\r");
    expect(two.injectInput).not.toHaveBeenCalled();
  });

  it("skips a member that is asking for a password", async () => {
    const one = open("a");
    const two = open("b", { password: true });
    setBroadcastMembers(["a", "b"]);
    const result = await sendCommand("a", one.handle, "ls", true);
    expect(result).toEqual({ sent: 1, skipped: 1, secret: false });
    expect(two.injectInput).not.toHaveBeenCalled();
  });
});
