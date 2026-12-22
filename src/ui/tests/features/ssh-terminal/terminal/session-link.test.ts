import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalLinkEvents } from "@/types/ssh-terminal/terminal-link";
import { buildToolEntries } from "../../../../features/ssh-terminal/terminal-tools/tool-entries";
import { maybeOfferPasswordFill } from "../../../../features/ssh-terminal/terminal/session/password-fill";
import { uploadImage } from "../../../../features/ssh-terminal/terminal/session/uploads";
import { fixture } from "./session-fixture";

const pluginWsUrl = vi.hoisted(() => vi.fn());
vi.mock("@/lib/plugin-transport", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  pluginWsUrl,
}));

let events: TerminalLinkEvents;
const line = {
  write: vi.fn(),
  resize: vi.fn(),
  setRecording: vi.fn(),
  close: vi.fn(),
};
const open = vi.fn((next: TerminalLinkEvents) => {
  events = next;
  return line;
});

function linked() {
  const f = fixture({ ip: "", port: 0, username: "", name: "COM3" });
  f.session.props = {
    ...f.session.props,
    sessionTabId: "serial-1",
    link: {
      detail: "COM3 | 9600 8N1",
      open,
      tools: () => [{ key: "sendBreak", label: "Break", run: vi.fn() }],
    },
  };
  return f;
}

async function connected() {
  const f = linked();
  await f.session.connectToHost(80, 24);
  events.onOpen();
  return f;
}

beforeEach(() => vi.clearAllMocks());

describe("a terminal over a link", () => {
  it("opens the link instead of a socket and never asks for a username", async () => {
    const { session, socket } = linked();
    await session.connectToHost(80, 24);
    expect(open).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      cols: 80,
      rows: 24,
    });
    expect(pluginWsUrl).not.toHaveBeenCalled();
    expect(session.state.askingUsername).toBe(false);
    expect(session.state).toMatchObject({
      isConnecting: true,
      isConnected: false,
    });
    // What was there before is let go.
    expect(socket.close).toHaveBeenCalled();
    events.onOpen();
    expect(session.state).toMatchObject({
      isConnecting: false,
      isConnected: true,
    });
  });

  it("draws what comes in and sends input and the size", async () => {
    const { session, term } = await connected();
    const seen = vi.fn();
    session.handle.subscribeOutput(seen);
    events.onData("Router>");
    expect(seen).toHaveBeenCalledWith("Router>");
    await vi.waitFor(() =>
      expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe(
        "Router>",
      ),
    );
    term.input("en\r");
    session.handle.sendInput("show ver\r");
    session.send({ type: "resize", data: { cols: 100, rows: 30 } });
    expect(line.resize).toHaveBeenCalledWith(100, 30);
    session.send({ type: "input", data: 5 });
    expect(line.write.mock.calls).toEqual([["en\r"], ["show ver\r"]]);
  });

  it("knows whether it is recorded, and forgets it on a new connection", async () => {
    const { session } = await connected();
    events.onRecording({ active: true, required: true });
    expect(session.state.recording).toEqual({ active: true, required: true });
    session.send({ type: "set_recording", data: { on: false } });
    expect(line.setRecording).toHaveBeenCalledWith(false);
    const old = events;
    session.reconnect();
    expect(session.state.recording).toBeNull();
    old.onRecording({ active: true, required: false });
    expect(session.state.recording).toBeNull();
  });

  it("shows why it never opened, and tries again on Reconnect", async () => {
    const { session } = linked();
    await session.connectToHost(80, 24);
    events.onClose("in use");
    expect(session.state).toMatchObject({
      isConnecting: false,
      isConnected: false,
      connectionError: "in use",
      showDisconnected: false,
    });
    expect(session.shouldNotReconnect).toBe(true);
    session.reconnect();
    expect(open).toHaveBeenCalledTimes(2);
    events.onOpen();
    expect(session.state).toMatchObject({
      isConnected: true,
      connectionError: null,
    });
  });

  it("keeps the output of a device that was unplugged and waits for Reconnect", async () => {
    const { session, term } = await connected();
    session.env.config.autoReconnect = true;
    events.onData("booting");
    await vi.waitFor(() =>
      expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe(
        "booting",
      ),
    );
    events.onClose("unplugged");
    expect(session.state).toMatchObject({
      isConnected: false,
      showDisconnected: true,
      connectionError: null,
    });
    expect(session.env.addLog).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", message: "unplugged" }),
    );
    expect(session.reconnectTimer).toBeNull();
    session.reconnect();
    expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe(
      "booting",
    );
    expect(session.state.showDisconnected).toBe(false);
  });

  it("ignores a link it has let go of", async () => {
    const { session } = await connected();
    const old = events;
    session.disconnect();
    expect(line.close).toHaveBeenCalledTimes(1);
    old.onData("late");
    old.onOpen();
    old.onClose("late");
    expect(session.state).toMatchObject({
      isConnected: false,
      connectionError: null,
      showDisconnected: false,
    });

    session.reconnect();
    const latest = events;
    session.dispose();
    expect(line.close).toHaveBeenCalledTimes(2);
    latest.onClose("gone");
    expect(session.state.connectionError).toBeNull();
  });

  it("offers its own tools and none that need a login or files", async () => {
    const { session } = await connected();
    const keys = (s: typeof session) =>
      buildToolEntries((key) => key, {
        sessionId: "serial-1",
        hostName: "COM3",
        handle: () => s.handle,
      }).map((entry) => entry.key);
    expect(keys(session)).toEqual(
      expect.arrayContaining([
        "sendBreak",
        "zoomIn",
        "zoomOut",
        "broadcast",
        "saveOutput",
      ]),
    );
    for (const key of ["fillPassword", "resetShell", "sendFile"]) {
      expect(keys(session)).not.toContain(key);
    }
    expect(keys(fixture().session)).toEqual(
      expect.arrayContaining(["fillPassword", "resetShell"]),
    );
  });

  it("never offers a saved password or uploads a pasted picture", async () => {
    const { session, confirm } = await connected();
    session.props.hostConfig.password = "x";
    maybeOfferPasswordFill(session, "Password: ");
    expect(confirm).not.toHaveBeenCalled();
    events.onData("Password: ");
    expect(session.passwordInput).toBe(true);
    expect(await session.handle.fillPassword()).toBe("no-password");

    await uploadImage(
      session,
      new File(["x"], "a.png", { type: "image/png" }),
      "clipboard",
    );
    expect(session.state.uploading).toBe(false);
    expect(line.write).not.toHaveBeenCalled();
  });
});
