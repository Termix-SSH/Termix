// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

async function load() {
  vi.resetModules();
  const registry =
    await import("../../../../../features/ssh-terminal/session-registry");
  const store =
    await import("../../../../../features/ssh-terminal/terminal-tools/broadcast/broadcast-store");
  return { registry, store };
}

function terminal(overrides: Record<string, unknown> = {}) {
  return {
    sendInput: vi.fn(),
    paste: vi.fn(),
    subscribeOutput: () => () => {},
    isConnected: vi.fn(() => true),
    isAtPasswordPrompt: vi.fn(() => false),
    getInputModes: vi.fn(() => ({
      applicationCursor: false,
      bracketedPaste: true,
      backspace: "normal",
    })),
    injectInput: vi.fn(),
    fillPassword: vi.fn(async () => "filled"),
    ...overrides,
  };
}

describe("broadcast across tabs (#126)", () => {
  it("types into terminals that live in other tabs", async () => {
    const { registry, store } = await load();
    const a = terminal();
    const b = terminal();
    registry.registerSession({ id: "a", hostId: 1 }, a as never);
    registry.registerSession({ id: "b", hostId: 2 }, b as never);

    store.setBroadcastMembers(["a", "b"]);
    // Every tab follows the same group.
    expect(store.getBroadcastState().members).toEqual(["a", "b"]);

    store.mirrorTypedInput("a", "ls");
    store.mirrorTypedInput("a", "\r");
    expect(b.injectInput.mock.calls).toEqual([["ls"], ["\r"]]);
    expect(a.injectInput).not.toHaveBeenCalled();

    await expect(
      store.sendToBroadcastGroup("uptime", { run: true }),
    ).resolves.toEqual({ sent: 2, skipped: 0 });
    expect(a.injectInput).toHaveBeenCalledWith("\x1b[200~uptime\x1b[201~\r");
  });

  it("lists the terminals of every tab as targets", async () => {
    const { registry, store } = await load();
    registry.registerSession({ id: "a", hostId: 1 }, terminal() as never);
    registry.registerSession({ id: "b", hostId: 2 }, terminal() as never);
    const stop = registry.subscribeInputSessions(() => {});
    expect(
      registry.inputSessionsSnapshot().map((session) => session.id),
    ).toEqual(["a", "b"]);
    stop();
  });

  it("keeps a password typed at a prompt in its own terminal", async () => {
    const { registry, store } = await load();
    const a = terminal({ isAtPasswordPrompt: () => true });
    const b = terminal();
    registry.registerSession({ id: "a", hostId: 1 }, a as never);
    registry.registerSession({ id: "b", hostId: 2 }, b as never);
    store.setBroadcastMembers(["a", "b"]);

    store.mirrorTypedInput("a", "secret");
    store.mirrorTypedInput("a", "\x03");
    expect(b.injectInput.mock.calls).toEqual([["\x03"]]);
  });

  it("ends the group when the other tab closes", async () => {
    const { registry, store } = await load();
    registry.registerSession({ id: "a", hostId: 1 }, terminal() as never);
    const closeB = registry.registerSession(
      { id: "b", hostId: 2 },
      terminal() as never,
    );
    store.setBroadcastMembers(["a", "b"]);
    closeB();
    expect(store.getBroadcastState().members).toEqual([]);
  });
});
