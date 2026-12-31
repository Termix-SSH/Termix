import { afterEach, describe, expect, it, vi } from "vitest";
import { UpkeepChecks } from "../../../../features/host-metrics/upkeep/check.js";
import type { HostShell } from "../../../../features/host-metrics/upkeep/host-shell.js";
import { alpine, debian } from "./recorded-checks.js";

const host = { id: 7 } as never;
const ok = (stdout: string) => ({ stdout, stderr: "", code: 0 });

function shellOf(
  posix: HostShell["posix"],
  platform: "linux" | "darwin" = "linux",
): HostShell {
  return {
    platform: async () => platform,
    posix,
    powerShell: vi.fn(),
    drop: vi.fn(),
  };
}

const look = { password: "", updates: true };

afterEach(() => {
  vi.useRealTimers();
});

describe("looking up the updates of a host", () => {
  it("gives the list, as root, without installing", async () => {
    const posix = vi.fn(async (..._args: unknown[]) => ok(debian));
    const check = await new UpkeepChecks(shellOf(posix)).check(
      "ann",
      host,
      look,
    );
    expect(check).toMatchObject({
      hostId: 7,
      manager: "apt",
      problem: null,
      kernel: false,
      self: false,
    });
    expect(check.packages).toHaveLength(3);
    expect(posix).toHaveBeenCalledOnce();
    expect(posix.mock.calls[0][2]).toMatchObject({ root: true });
  });

  it("warns about a new kernel", async () => {
    const text = alpine.replace("musl", "linux-lts");
    const check = await new UpkeepChecks(shellOf(async () => ok(text))).check(
      "ann",
      host,
      look,
    );
    expect(check.kernel).toBe(true);
  });

  it("answers pending when it takes long, and joins the same check", async () => {
    vi.useFakeTimers();
    let finish: (value: ReturnType<typeof ok>) => void = () => {};
    const posix = vi.fn(
      () => new Promise<ReturnType<typeof ok>>((resolve) => (finish = resolve)),
    );
    const checks = new UpkeepChecks(shellOf(posix), 5);
    const first = checks.check("ann", host, look);
    await vi.advanceTimersByTimeAsync(5);
    expect((await first).pending).toBe(true);
    const second = checks.check("ann", host, look);
    finish(ok(debian));
    expect((await second).packages).toHaveLength(3);
    expect(posix).toHaveBeenCalledOnce();
  });

  it("tells a slow host from one that is gone", async () => {
    const problemOf = async (message: string) =>
      (
        await new UpkeepChecks(
          shellOf(async () => {
            throw new Error(message);
          }),
        ).check("ann", host, look)
      ).problem;
    expect(await problemOf("Command timeout after 300000ms")).toBe("failed");
    expect(await problemOf("connect ECONNREFUSED")).toBe("unreachable");
  });

  it("says what is missing", async () => {
    const said = async (stderr: string, password = "") =>
      (
        await new UpkeepChecks(
          shellOf(async () => ({ stdout: "", stderr, code: 1 })),
        ).check("ann", host, { ...look, password })
      ).problem;
    expect(await said("sudo: a password is required")).toBe("password");
    expect(await said("sudo: 1 incorrect password attempt", "x")).toBe(
      "wrong_password",
    );
    expect(await said("me is not in the sudoers file.", "x")).toBe(
      "not_allowed",
    );
    expect(await said("sh: sudo: not found")).toBe("not_allowed");
  });

  it("leaves macOS updates alone", async () => {
    const posix = vi.fn(async () => ok("mac.local"));
    const checks = new UpkeepChecks(shellOf(posix, "darwin"));
    expect((await checks.check("ann", host, look)).problem).toBe("unsupported");
    expect(posix).not.toHaveBeenCalled();
    // A restart is fine there.
    const restart = await checks.check("ann", host, {
      password: "",
      updates: false,
    });
    expect(restart.problem).toBeNull();
  });
});
