// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

async function loadRegistry() {
  vi.resetModules();
  return import("../../../features/ssh-terminal/session-registry");
}

function terminal() {
  const output = new Set<(data: string) => void>();
  return {
    sendInput: vi.fn(),
    paste: vi.fn(),
    isConnected: () => true,
    subscribeOutput: (listener: (data: string) => void) => {
      output.add(listener);
      return () => output.delete(listener);
    },
    emit: (data: string) => output.forEach((listener) => listener(data)),
  };
}

describe("sessions across tabs", () => {
  it("lets actions type into a tab's terminal", async () => {
    const registry = await loadRegistry();
    const handle = terminal();
    const unregister = registry.registerSession(
      { id: "tab-1", hostId: 7, hostName: "web" },
      handle as never,
    );

    expect(registry.listInputSessions()).toEqual([
      { id: "tab-1", hostId: 7, hostName: "web" },
    ]);
    expect(registry.sendToSession("tab-1", "uptime", { run: true })).toBe(true);
    expect(handle.sendInput).toHaveBeenCalledWith("uptime\r");

    expect(registry.sendToActive("ls")).toBe(true);
    expect(handle.paste).toHaveBeenCalledWith("ls");

    unregister();
    expect(registry.sendToSession("tab-1", "ls")).toBe(false);
    expect(registry.listInputSessions()).toEqual([]);
  });

  it("sends to the tab focused last", async () => {
    const registry = await loadRegistry();
    const a = terminal();
    const b = terminal();
    registry.registerSession({ id: "a", hostId: 1 }, a as never);
    registry.registerSession({ id: "b", hostId: 2 }, b as never);
    registry.setActiveSession("a");

    await registry.sendToActive("whoami", { run: true });
    expect(a.sendInput).toHaveBeenCalledWith("whoami\r");
    expect(b.sendInput).not.toHaveBeenCalled();
  });

  it("gives the macros panel the open sessions", async () => {
    const registry = await loadRegistry();
    const handle = terminal();
    registry.registerSession({ id: "tab-1", hostId: 7 }, handle as never);

    const stop = registry.subscribeInputSessions(() => {});
    expect(registry.inputSessionsSnapshot()).toEqual([
      { id: "tab-1", hostId: 7 },
    ]);

    const input = registry.getInputHandle("tab-1")!;
    const seen: string[] = [];
    const off = input.subscribeOutput((data) => seen.push(data));
    input.sendInput("make\r");
    expect(handle.sendInput).toHaveBeenCalledWith("make\r");
    handle.emit("done");
    expect(seen).toEqual(["done"]);

    off();
    stop();
  });

  it("forgets a closed tab and its input handle", async () => {
    const registry = await loadRegistry();
    const close = registry.registerSession(
      { id: "tab", hostId: 7 },
      terminal() as never,
    );
    close();
    expect(registry.getInputHandle("tab")).toBeNull();
    expect(registry.sendToSession("tab", "ls")).toBe(false);
  });

  it("keeps the full terminal handle private", async () => {
    const registry = await loadRegistry();
    registry.registerSession({ id: "tab", hostId: 7 }, terminal() as never);
    expect(Object.keys(registry.listInputSessions()[0])).toEqual([
      "id",
      "hostId",
    ]);
  });
});
