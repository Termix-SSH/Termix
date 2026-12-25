import { terminalOperations } from "../../../features/ssh-terminal/manifest-operations.js";
import { matchesWhen } from "../../../plugins/sdk/operations.js";
import { describe, expect, it, vi } from "vitest";
import type {
  PluginContext,
  PluginOperationContext,
} from "../../../plugins/sdk/backend.js";
import { registerOperations } from "../../../features/ssh-terminal/operations.js";

function setup(enableSsh: boolean) {
  const handlers = new Map<
    string,
    { run: (i: unknown, c: PluginOperationContext) => Promise<unknown> }
  >();
  const exec = vi.fn(async () => ({ code: 0, stdout: "", stderr: "" }));
  const ctx = {
    currentActor: () => "user-1",
    hosts: { get: async (id: number) => ({ id, enableSsh }) },
    ssh: { exec },
    operations: {
      register: (id: string, h: never) => handlers.set(id, h),
    },
  } as unknown as PluginContext;
  registerOperations(ctx, {} as never);
  const run = () =>
    handlers
      .get("ssh-terminal.check-login")!
      .run({}, { hostId: 4 } as PluginOperationContext) as Promise<{
      data: { status: string };
    }>;
  return { run, exec };
}

describe("ssh-terminal.check-login", () => {
  it("skips a host whose SSH protocol is off (#95)", async () => {
    const { run, exec } = setup(false);
    const result = await run();
    expect(result.data.status).toBe("unknown");
    expect(exec).not.toHaveBeenCalled();
  });

  it("logs in to a host with SSH on, with a command PowerShell and cmd run too (#103)", async () => {
    const { run, exec } = setup(true);
    const result = await run();
    expect(result.data.status).toBe("ok");
    expect(exec).toHaveBeenCalledWith(4, "exit 0", expect.anything());
  });

  it("does not apply to a host with the login check off", () => {
    const action = terminalOperations.actions!.find(
      (item) => item.id === "ssh-terminal.check-login",
    )!;
    const settings = { enableTerminal: true, loginCheck: true };
    expect(matchesWhen(action.when, { settings })).toBe(true);
    expect(
      matchesWhen(action.when, {
        settings: { ...settings, loginCheck: false },
      }),
    ).toBe(false);
  });
});
