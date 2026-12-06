/**
 * Docker shows the launcher's exit code as the container's, so a core the
 * kernel ended for using too much memory must read as that (#1956).
 */
import { describe, expect, it } from "vitest";
import {
  createOomTracker,
  exitCodeFor,
  readOomKills,
  stopMessage,
} from "../../../../plugins/sandbox/launcher/exit.js";

const files = (map: Record<string, string>) => (file: string) => {
  if (file in map) return map[file];
  throw new Error("ENOENT");
};

describe("launcher exit code", () => {
  it("passes core's own exit code through", () => {
    expect(exitCodeFor(0, null)).toBe(0);
    expect(exitCodeFor(1, null)).toBe(1);
  });

  it("gives 128 plus the number of the signal that ended core", () => {
    expect(exitCodeFor(null, "SIGKILL")).toBe(137);
    expect(exitCodeFor(null, "SIGTERM")).toBe(143);
    expect(exitCodeFor(null, "SIGSEGV")).toBe(139);
  });

  it("gives 1 when there is neither a code nor a signal", () => {
    expect(exitCodeFor(null, null)).toBe(1);
  });
});

describe("out of memory kills", () => {
  it("reads cgroup v2", () => {
    expect(
      readOomKills(
        files({
          "/sys/fs/cgroup/memory.events":
            "low 0\nhigh 0\nmax 42\noom 2\noom_kill 2\noom_group_kill 0\n",
        }),
      ),
    ).toBe(2);
  });

  it("reads cgroup v1", () => {
    expect(
      readOomKills(
        files({
          "/sys/fs/cgroup/memory/memory.oom_control":
            "oom_kill_disable 0\nunder_oom 0\noom_kill 3\n",
        }),
      ),
    ).toBe(3);
  });

  it("is null without a cgroup to ask", () => {
    expect(readOomKills(files({}))).toBeNull();
  });
});

describe("out of memory kills of core", () => {
  it("are core's when no plugin was killed", () => {
    let kills = 0;
    const oom = createOomTracker(() => kills);
    kills = 1;
    expect(oom.coreRanOutOfMemory()).toBe(true);
  });

  it("leave out kills from before the launcher started", () => {
    const oom = createOomTracker(() => 3);
    expect(oom.coreRanOutOfMemory()).toBe(false);
  });

  it("leave out a plugin the kernel stopped earlier", () => {
    let kills = 0;
    const oom = createOomTracker(() => kills);
    kills = 1;
    oom.pluginKilled();
    expect(oom.coreRanOutOfMemory()).toBe(false);
  });

  it("still find core's kill after a plugin's", () => {
    let kills = 0;
    const oom = createOomTracker(() => kills);
    kills = 1;
    oom.pluginKilled();
    kills = 2;
    expect(oom.coreRanOutOfMemory()).toBe(true);
  });

  it("are never core's without a cgroup to ask", () => {
    expect(createOomTracker(() => null).coreRanOutOfMemory()).toBe(false);
  });
});

describe("stop message", () => {
  it("says nothing when core exited by itself", () => {
    expect(stopMessage(null, false, null)).toBeNull();
  });

  it("names the memory limit when the kernel ended core for it", () => {
    const message = stopMessage("SIGKILL", true, 512);
    expect(message).toContain("ran out of memory");
    expect(message).toContain("limit of 512 MB");
  });

  it("leaves the limit out when there is none", () => {
    expect(stopMessage("SIGKILL", true, null)).not.toContain(" MB");
  });

  it("names the signal otherwise", () => {
    expect(stopMessage("SIGKILL", false, 512)).toBe(
      "Termix was stopped by SIGKILL",
    );
    expect(stopMessage("SIGSEGV", false, null)).toBe(
      "Termix was stopped by SIGSEGV",
    );
  });
});
