import { afterEach, describe, expect, it, vi } from "vitest";
import { createHostShell } from "../../../../features/host-metrics/upkeep/host-shell.js";
import { PlannedOutages } from "../../../../features/host-metrics/upkeep/planned.js";
import {
  UpkeepRuns,
  type UpkeepDeps,
} from "../../../../features/host-metrics/upkeep/runs.js";
import { outagePlanned, planOutage } from "../../../../hosts/maintenance.js";

const exec = vi.hoisted(() => ({
  /** Every command line and stdin that went to a host. */
  sent: [] as { command: string; stdin: string }[],
  answer: (_script: string): string | Error => "",
}));

vi.mock("../../../../hosts/commands.js", () => ({
  detectHostPlatform: async () => "linux",
  execPowerShell: async () => ({ stdout: "", stderr: "", code: 0 }),
  execCommand: async (
    _client: unknown,
    command: string,
    _timeout: number,
    stdin = "",
  ) => {
    exec.sent.push({ command, stdin });
    const answer = exec.answer(readable(stdin));
    if (answer instanceof Error) throw answer;
    const refused = /^STDERR:/.test(answer);
    return {
      stdout: refused ? "" : answer,
      stderr: refused ? answer.slice(7) : "",
      code: refused || answer.startsWith("SCRIPT_ERR") ? 1 : 0,
    };
  },
}));

/** The script inside the stdin, which carries it as base64. */
function readable(stdin: string): string {
  return stdin
    .split(/\s+|'|"/)
    .filter((part) => part.length > 40 && /^[A-Za-z0-9+/=]+$/.test(part))
    .map((part) => Buffer.from(part, "base64").toString("utf8"))
    .concat(stdin)
    .join("\n");
}

const kind = (script: string) => {
  if (script.includes("nohup")) return "start";
  if (script.includes("@@GONE")) return "follow";
  if (script.includes("systemctl reboot")) return "restart";
  if (script.includes("systemctl poweroff")) return "shutdown";
  if (script.includes("boot_id")) return "boot";
  return "forget";
};

const step = (log: string, code: number | "" = "", beat = 1, from = 0) =>
  `@@BEAT\n${beat}\n@@CODE\n${code}${code === "" ? "" : "\n"}@@NEXT\n${from + log.length}\n@@SIZE\n${from + log.length}\n@@LOG\n${log}`;

const SECRET = "correct-horse-9";

function setup(
  options: { edit?: (id: number) => boolean; noLogin?: boolean } = {},
) {
  const store = new Map<string, unknown>();
  const kvWrites: string[] = [];
  const audit: Record<string, unknown>[] = [];
  const alerts: Record<string, unknown>[] = [];
  const logs: unknown[] = [];
  const jobs: { calls: [string, unknown][]; input: Record<string, unknown> }[] =
    [];
  let clock = 1_000_000;
  let onSleep: (() => void) | null = null;
  const kv = {
    get: async (key: string) => structuredClone(store.get(key) ?? null),
    set: async (key: string, value: unknown) => {
      kvWrites.push(JSON.stringify(value));
      store.set(key, structuredClone(value));
    },
    delete: async (key: string) => store.delete(key),
    list: async () => [...store.keys()],
  };
  const dropped: number[] = [];
  const planned = new PlannedOutages(kv as never);
  const shell = createHostShell({
    withConnection: async (
      _host: unknown,
      _options: unknown,
      work: (client: never) => unknown,
    ) => work({} as never),
    dropPooled: (_pool: string, id: number) => void dropped.push(id),
  } as never);
  const log = (...args: unknown[]) => void logs.push(args);
  const make = () =>
    new UpkeepRuns({
      ctx: {
        asUser: (_user: string, work: () => unknown) => work(),
        audit: { record: async (entry: never) => void audit.push(entry) },
        hosts: {
          checkAccess: async (id: number) => ({
            hasAccess: options.edit?.(id) ?? true,
          }),
        },
        kv,
        notify: { send: async (entry: never) => void alerts.push(entry) },
      } as never,
      log: { info: log, warn: log, error: log } as never,
      shell,
      planned,
      resolve: async (id) =>
        options.noLogin ? null : ({ id, username: "me" } as never),
      refresh: async () => ({ rebootNeeded: true }),
      jobs: {
        start: (input: Record<string, unknown>) => {
          const calls: [string, unknown][] = [];
          jobs.push({ calls, input });
          const call = (name: string) => (value?: unknown) =>
            void calls.push([name, value]);
          return {
            update: call("update"),
            done: call("done"),
            fail: call("fail"),
            stopped: call("stopped"),
          };
        },
      } as never,
      reopen: async (id, from) => void logs.push(["reopen", id, from]),
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
        onSleep?.();
        await Promise.resolve();
      },
    } satisfies UpkeepDeps);
  return {
    runs: make(),
    make,
    store,
    kvWrites,
    audit,
    alerts,
    logs,
    jobs,
    dropped,
    now: () => clock,
    whenSleeping: (work: (() => void) | null) => (onSleep = work),
  };
}

const updates = (ids: number[], password = "") => ({
  action: "updates" as const,
  securityOnly: false,
  hosts: ids.map((id) => ({ id, name: `web-${id}` })),
  passwordFor: () => password,
});
const power = (action: "restart" | "shutdown") => ({
  ...updates([7]),
  action,
});

afterEach(() => {
  exec.sent.length = 0;
  exec.answer = () => "";
  planOutage(7, null);
});

describe("installing updates", () => {
  it("shows the output and the result, and cleans up", async () => {
    const t = setup();
    let read = 0;
    const seen: string[] = [];
    exec.answer = (script) => {
      const what = kind(script);
      seen.push(what);
      if (what !== "follow") return "started";
      return read++ === 0
        ? step("Get:1 bash\n")
        : step("Setting up bash\n", 0, 2, 11);
    };
    const { run, done } = t.runs.start("ann", updates([7]));
    await done;
    expect(run).toMatchObject({ state: "done" });
    expect(run.hosts[0]).toMatchObject({
      state: "ok",
      output: "Get:1 bash\nSetting up bash\n",
      rebootNeeded: true,
    });
    expect(seen).toEqual(["start", "follow", "follow", "forget"]);
    expect(t.jobs[0].calls.at(-1)).toEqual([
      "done",
      { key: "jobs.detail.upkeep.restartNeeded", params: { count: 1 } },
    ]);
    expect(t.audit).toEqual([
      expect.objectContaining({
        action: "host_updates_install",
        resourceId: "7",
        resourceName: "web-7",
        success: true,
      }),
    ]);
    // Nothing is left to pick up.
    expect([...t.store.keys()]).toEqual([]);
    expect(t.runs.get("ann", run.id)).toBe(run);
    expect(t.runs.get("bob", run.id)).toBeNull();
  });

  it("goes on when the connection drops, from where it was", async () => {
    const t = setup();
    const states: string[] = [];
    let read = 0;
    exec.answer = (script) => {
      if (kind(script) !== "follow") return "started";
      read++;
      if (read === 1) return step("one\n");
      if (read < 6) return new Error("Connection lost");
      expect(script).toContain("tail -c +5");
      return step("two\n", 0, 9, 4);
    };
    const { run, done } = t.runs.start("ann", updates([7]));
    t.whenSleeping(() => states.push(run.hosts[0].state));
    await done;
    expect(states).toContain("reconnecting");
    expect(run.hosts[0]).toMatchObject({ state: "ok", output: "one\ntwo\n" });
    expect(t.dropped).toContain(7);
    const details = t.jobs[0].calls
      .filter(([name]) => name === "update")
      .map(([, value]) => (value as { detail: unknown }).detail);
    expect(details).toContainEqual({ key: "jobs.detail.upkeep.reconnecting" });
    expect(
      exec.sent.filter((s) => /nohup/.test(readable(s.stdin))),
    ).toHaveLength(1);
  });

  it("follows an update whose start was cut off", async () => {
    const t = setup();
    exec.answer = (script) =>
      kind(script) === "start"
        ? new Error("Connection lost")
        : step("done\n", 0);
    const { run, done } = t.runs.start("ann", updates([7]));
    await done;
    expect(run.hosts[0].state).toBe("ok");
  });

  it("is picked up again after Termix restarts, under the same job", async () => {
    const t = setup();
    exec.answer = (script) =>
      kind(script) === "follow" ? step("one\n", "", t.now()) : "started";
    const first = t.runs.start("ann", updates([7, 8, 9, 10, 11], SECRET));
    let polls = 0;
    await new Promise<void>((resolve) =>
      t.whenSleeping(() => {
        if (++polls === 12) {
          t.runs.dispose();
          resolve();
        }
      }),
    );
    await first.done;
    t.whenSleeping(null);
    expect(first.run.state).toBe("running");
    const started = exec.sent.filter((s) => /nohup/.test(readable(s.stdin)));
    expect(started).toHaveLength(4);

    exec.answer = (script) =>
      kind(script) === "follow" ? step("one\ntwo\n", 0) : "";
    const again = t.make();
    await again.resume();
    const run = again.get("ann", first.run.id);
    await vi.waitFor(() => expect(run?.state).toBe("done"));
    expect(run?.jobId).toBe(first.run.jobId);
    expect(run?.hosts.map((h) => h.state)).toEqual([
      "ok",
      "ok",
      "ok",
      "ok",
      "skipped",
    ]);
    expect(run?.hosts[0].output).toBe("one\ntwo\n");
    expect(run?.hosts[4].problem).toBe("termix_restarted");
    expect(t.logs).toContainEqual(["reopen", first.run.jobId, "interrupted"]);
    // It only followed them. No update started twice.
    expect(
      exec.sent.filter((s) => /nohup/.test(readable(s.stdin))),
    ).toHaveLength(4);
    expect([...t.store.keys()]).toEqual([]);
  });

  it("keeps the sudo password out of argv, logs, storage, jobs and audit", async () => {
    const t = setup();
    exec.answer = (script) =>
      kind(script) === "start"
        ? "STDERR:Sorry, try again.\nsudo: 1 incorrect password attempt"
        : "";
    const { run, done } = t.runs.start("ann", updates([7], SECRET));
    await done;
    expect(run.hosts[0].problem).toBe("wrong_password");
    // It did travel, on stdin.
    expect(readable(exec.sent[0].stdin)).toContain(SECRET);
    const base64 = Buffer.from(SECRET).toString("base64").replace(/=+$/, "");
    for (const place of [
      exec.sent.map((s) => s.command),
      t.logs,
      t.kvWrites,
      t.audit,
      t.jobs,
      t.alerts,
      run,
    ]) {
      const text = JSON.stringify(place);
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(base64);
    }
  });

  it("only sends a typed password to the hosts it was typed for", async () => {
    const t = setup();
    exec.answer = (script) =>
      kind(script) === "follow" ? step("ok\n", 0) : "started";
    await t.runs.start("ann", {
      ...updates([7, 8]),
      passwordFor: (id) => (id === 8 ? SECRET : ""),
    }).done;
    const starts = exec.sent.filter((s) => /nohup/.test(readable(s.stdin)));
    expect(starts.map((s) => readable(s.stdin).includes(SECRET))).toEqual([
      false,
      true,
    ]);
  });

  it("asks for a password when sudo wants one", async () => {
    const t = setup();
    exec.answer = () => "STDERR:sudo: a password is required";
    const { run, done } = t.runs.start("ann", updates([7]));
    await done;
    expect(run.hosts[0]).toMatchObject({
      state: "failed",
      problem: "password",
    });
  });

  it("says when a shared host comes without a login", async () => {
    const { run, done } = setup({ noLogin: true }).runs.start(
      "ann",
      updates([7]),
    );
    await done;
    expect(run.hosts[0].problem).toBe("unreachable");
    expect(run.hosts[0].error).toContain("no login");
    expect(exec.sent).toHaveLength(0);
  });

  it("goes on with the other hosts when one fails", async () => {
    const t = setup({ edit: (id) => id !== 8 });
    let follows = 0;
    exec.answer = (script) => {
      if (kind(script) !== "follow") return "started";
      return ++follows === 1
        ? step("E: No space left on device\n", 100)
        : step("fine\n", 0);
    };
    const { run, done } = t.runs.start("ann", updates([7, 8, 9]));
    await done;
    expect(run.hosts.map((h) => [h.state, h.problem])).toEqual([
      ["failed", "failed"],
      ["failed", "not_allowed"],
      ["ok", null],
    ]);
    expect(run.hosts[0].error).toBe("E: No space left on device");
    expect(t.jobs[0].calls.at(-1)).toEqual([
      "fail",
      {
        key: "jobs.detail.upkeep.failedOn",
        params: { failed: 2, total: 3 },
      },
    ]);
    expect(t.audit.map((entry) => entry.success)).toEqual([false, false, true]);
  });

  it("never runs two things on one host", async () => {
    const t = setup();
    exec.answer = (script) =>
      kind(script) === "follow" ? step("ok\n", 0) : "started";
    const first = t.runs.start("ann", updates([7]));
    const second = t.runs.start("bob", updates([7]));
    await Promise.all([first.done, second.done]);
    expect(first.run.hosts[0].state).toBe("ok");
    expect(second.run.hosts[0].problem).toBe("busy");
  });

  it("says when the update died or the host never answers again", async () => {
    const t = setup();
    exec.answer = (script) =>
      kind(script) === "follow" ? step("one\n", "", 5, 0) : "started";
    const died = t.runs.start("ann", updates([7]));
    await died.done;
    expect(died.run.hosts[0].problem).toBe("cut_off");
    exec.answer = (script) =>
      kind(script) === "follow" ? new Error("No route") : "started";
    const lost = t.runs.start("ann", updates([7]));
    await lost.done;
    expect(lost.run.hosts[0].problem).toBe("lost");
  });
});

describe("restarting and shutting down", () => {
  it("waits until the host is back and keeps alerts quiet", async () => {
    const t = setup();
    let restarted = false;
    let boots = 0;
    exec.answer = (script) => {
      if (kind(script) === "restart") {
        restarted = true;
        return new Error("Connection closed");
      }
      if (!restarted) return "id:aaaa:100";
      if (++boots < 6) {
        expect(outagePlanned(7, t.now())).toBe(true);
        return new Error("No route");
      }
      return "id:bbbb:100";
    };
    const { run, done } = t.runs.start("ann", power("restart"));
    await done;
    expect(run.hosts[0]).toMatchObject({ state: "ok", problem: null });
    expect(t.jobs[0].calls.at(-1)).toEqual([
      "done",
      { key: "jobs.detail.upkeep.back", params: { seconds: 30 } },
    ]);
    expect(t.alerts).toEqual([]);
    expect(t.audit[0]).toMatchObject({ action: "host_restart", success: true });
    // A status check can be late, so it stays quiet a little longer.
    expect(outagePlanned(7, t.now() + 60_000)).toBe(true);
    expect(outagePlanned(7, t.now() + 10 * 60_000)).toBe(false);
  });

  it("fails and sends its own alert when the host stays away", async () => {
    const t = setup();
    let restarted = false;
    exec.answer = (script) => {
      if (kind(script) === "restart") restarted = true;
      return restarted ? new Error("No route") : "id:aaaa:100";
    };
    const { run, done } = t.runs.start("ann", power("restart"));
    await done;
    expect(run.hosts[0].problem).toBe("not_back");
    expect(t.alerts).toEqual([
      expect.objectContaining({
        title: "web-7 did not come back after a restart",
        audience: { userId: "ann" },
      }),
    ]);
    expect(outagePlanned(7, t.now())).toBe(false);
  });

  it("fails when the host was told to restart and did not", async () => {
    const t = setup();
    exec.answer = (script) => (kind(script) === "restart" ? "" : "id:aaaa:100");
    const { run, done } = t.runs.start("ann", power("restart"));
    await done;
    expect(run.hosts[0].problem).toBe("not_restarted");
    expect(t.alerts).toEqual([]);
  });

  it("does not wait when the host refuses", async () => {
    const t = setup();
    exec.answer = (script) =>
      kind(script) === "restart"
        ? "SCRIPT_ERR:Updates are still being installed on this host"
        : "id:aaaa:100";
    const { run, done } = t.runs.start("ann", power("restart"));
    await done;
    expect(run.hosts[0]).toMatchObject({
      problem: "failed",
      error: "Updates are still being installed on this host",
    });
    expect(outagePlanned(7, t.now())).toBe(false);
  });

  it("is done with a shut down once the host stops answering", async () => {
    const t = setup();
    let off = false;
    exec.answer = (script) => {
      if (kind(script) === "shutdown") {
        off = true;
        return "";
      }
      return off ? new Error("No route") : "id:aaaa:100";
    };
    const { run, done } = t.runs.start("ann", power("shutdown"));
    await done;
    expect(run.hosts[0].state).toBe("ok");
    expect(t.audit[0]).toMatchObject({ action: "host_shutdown" });
    expect(outagePlanned(7, t.now())).toBe(true);
  });
});
