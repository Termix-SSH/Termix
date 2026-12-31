import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildToolEntries } from "../../../../features/ssh-terminal/terminal-tools/tool-entries";
import type { TerminalHandle } from "../../../../features/ssh-terminal/terminal/terminal-types";

const toast = vi.hoisted(() => ({
  info: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
const copy = vi.hoisted(() => vi.fn(async () => true));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: copy }));

const KEYS = ["previousCommand", "nextCommand", "copyLastOutput"];

function tools(handle: Partial<TerminalHandle> | null) {
  const entries = buildToolEntries((key) => key, {
    sessionId: "a",
    hostName: "web",
    handle: () => handle && ({ focus: vi.fn(), ...handle } as TerminalHandle),
  });
  return {
    keys: entries.map((entry) => entry.key),
    run: (key: string) => entries.find((entry) => entry.key === key)!.run(),
  };
}

beforeEach(() => vi.clearAllMocks());

describe("tools for marked commands", () => {
  it("are left out where no command is marked", () => {
    const { keys } = tools({ hasCommands: () => false });
    expect(keys).not.toEqual(expect.arrayContaining([KEYS[0]]));
    expect(tools({ hasCommands: () => true }).keys).toEqual(
      expect.arrayContaining(KEYS),
    );
  });

  it("are in the palette, which has no terminal yet", () => {
    expect(tools(null).keys).toEqual(expect.arrayContaining(KEYS));
  });

  it("jump and copy", () => {
    const jumpToCommand = vi.fn(() => true);
    const { run } = tools({
      hasCommands: () => true,
      jumpToCommand,
      lastOutput: () => "out",
    });
    run("previousCommand");
    run("nextCommand");
    expect(jumpToCommand.mock.calls).toEqual([[-1], [1]]);
    run("copyLastOutput");
    expect(copy).toHaveBeenCalledWith("out");
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("say when there is nothing to go to or copy", () => {
    const { run } = tools({
      hasCommands: () => true,
      jumpToCommand: () => false,
      lastOutput: () => null,
    });
    run("previousCommand");
    run("copyLastOutput");
    expect(toast.info.mock.calls).toEqual([
      ["terminalTools.commands.none"],
      ["terminalTools.commands.none"],
    ]);
    expect(copy).not.toHaveBeenCalled();
  });
});
