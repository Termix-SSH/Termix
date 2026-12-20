import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  readSignalRequest,
  registerProcessSignalRoutes,
  signalScript,
} from "../../../../features/host-metrics/managers/process-signal.js";
import { ManagerInputError } from "../../../../features/host-metrics/managers/route-helpers.js";
import type { ManagerRoutesDeps } from "../../../../features/host-metrics/managers/types.js";

const runScript = (script: string) =>
  spawnSync("bash", ["-s"], { input: script, encoding: "utf8" });

describe("process signal input", () => {
  it("takes a pid, an allowed signal and the process name", () => {
    expect(
      readSignalRequest({ pid: 1234, signal: "TERM", name: "nginx" }),
    ).toEqual({ pid: 1234, signal: "TERM", name: "nginx" });
  });

  it("refuses bad pids, unknown signals and missing names", () => {
    const bad = [
      { pid: 1, signal: "TERM", name: "init" },
      { pid: -5, signal: "TERM", name: "x" },
      { pid: "12; rm -rf /", signal: "TERM", name: "x" },
      { pid: 12.5, signal: "TERM", name: "x" },
      { pid: 12, signal: "9; reboot", name: "x" },
      { pid: 12, signal: "SEGV", name: "x" },
      { pid: 12, signal: "TERM", name: "" },
      { pid: 12, signal: "TERM", name: "a\nb" },
      { pid: 12, signal: "TERM" },
      null,
    ];
    for (const body of bad) {
      expect(() => readSignalRequest(body)).toThrow(ManagerInputError);
    }
  });

  it("never puts the name into the script as plain text", () => {
    const script = signalScript({
      pid: 42,
      signal: "KILL",
      name: "$(touch /tmp/pwned)'",
    });
    expect(script).not.toContain("touch /tmp/pwned");
    expect(script).toContain("kill -KILL");
  });
});

describe.skipIf(!existsSync("/proc/self/comm"))("process signal script", () => {
  it("also matches the command line the slower poller shows", async () => {
    const child = spawn("sleep", ["31"]);
    try {
      const pid = child.pid!;
      const prefix = runScript(
        signalScript({ pid, signal: "TERM", name: "sl" }),
      );
      expect(prefix.status).toBe(1);
      const exited = new Promise<NodeJS.Signals | null>((resolve) =>
        child.on("exit", (_code, signal) => resolve(signal)),
      );
      const sent = runScript(
        signalScript({ pid, signal: "TERM", name: "sleep 31" }),
      );
      expect(sent.status).toBe(0);
      expect(await exited).toBe("SIGTERM");
    } finally {
      child.kill("SIGKILL");
    }
  });

  it("signals the process only while its name still matches", async () => {
    const child = spawn("sleep", ["30"]);
    try {
      const pid = child.pid!;
      const wrong = runScript(
        signalScript({ pid, signal: "TERM", name: "nginx" }),
      );
      expect(wrong.status).toBe(1);
      expect(wrong.stdout).toContain("now belongs to another process");

      const exited = new Promise<NodeJS.Signals | null>((resolve) =>
        child.on("exit", (_code, signal) => resolve(signal)),
      );
      const sent = runScript(
        signalScript({ pid, signal: "TERM", name: "sleep" }),
      );
      expect(sent.status).toBe(0);
      expect(await exited).toBe("SIGTERM");

      const gone = runScript(
        signalScript({ pid, signal: "TERM", name: "sleep" }),
      );
      expect(gone.status).toBe(1);
      expect(gone.stdout).toContain("That process is gone");
    } finally {
      child.kill("SIGKILL");
    }
  });
});

describe("process signal route", () => {
  it("needs edit access to the host", async () => {
    const handlers: Array<(req: unknown, res: unknown) => Promise<unknown>> =
      [];
    const app = {
      post: (_path: string, ...rest: unknown[]) => {
        handlers.push(rest[rest.length - 1] as never);
      },
    };
    const runOnHost = vi.fn(async () => ({ ok: true }));
    registerProcessSignalRoutes(
      app as never,
      {
        validateHostId: vi.fn(),
        runOnHost,
        log: { error: vi.fn() },
      } as unknown as ManagerRoutesDeps,
    );
    const res = { json: vi.fn(), status: vi.fn(() => res) };
    await handlers[0](
      { params: { id: "7" }, body: { pid: 10, signal: "TERM", name: "x" } },
      res,
    );
    expect(runOnHost).toHaveBeenCalledWith(7, "edit", expect.any(Function));
    expect(res.json).toHaveBeenCalledWith({ ok: true });
  });
});
