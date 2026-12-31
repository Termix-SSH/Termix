import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildBsdScript,
  buildSampleScript,
  parseLive,
  sampleSections,
} from "../../hosts/scripts/index.js";
import { readDisk } from "../../features/host-metrics/widgets/disk-collector.js";
import {
  logTime,
  readLogins,
} from "../../features/host-metrics/widgets/login-stats-collector.js";
import { readMemory } from "../../features/host-metrics/widgets/memory-collector.js";

const ROWS =
  "Filesystem Type 1024-blocks Used Available Capacity Mounted on\n" +
  "/dev/sda1 ext4 1000 500 500 50% /\n";

// The scripts run for real, with a df that hangs like on a dead NFS share
// whenever it is not told which disks to read.
describe.runIf(process.platform === "linux")("a hanging mount", () => {
  let dir: string;

  const tool = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  const run = (script: string) => {
    const started = Date.now();
    const result = spawnSync("sh", ["-c", script], {
      encoding: "utf8",
      env: { PATH: `${dir}:${process.env.PATH}` },
      timeout: 20_000,
    });
    const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
    return {
      text: sampleSections(result.stdout),
      calls,
      ms: Date.now() - started,
    };
  };
  const running = (pid: string) => {
    try {
      process.kill(Number(pid), 0);
      return true;
    } catch {
      return false;
    }
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "termix-df-"));
    const timeout = execFileSync("sh", ["-c", "command -v timeout"], {
      encoding: "utf8",
    }).trim();
    writeFileSync(join(dir, "calls"), "");
    writeFileSync(join(dir, "pids"), "");
    // The same time limit, only shorter.
    tool("timeout", `shift\nexec ${timeout} 0.3 "$@"`);
    tool(
      "df",
      `echo "$*" >>${dir}/calls
case "$*" in
*--*|-ikn) cat <<'ROWS'
${ROWS}ROWS
;;
*) echo $$ >>${dir}/pids; exec sleep 30 ;;
esac`,
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const linux = () =>
    buildSampleScript({
      parts: new Set(["inodes"]),
      facts: new Set(),
      mounts: ["/mnt/dead"],
    });

  it("does not hold up the sample, and the local disks still show", () => {
    const { text, calls, ms } = run(linux());

    expect(ms).toBeLessThan(10_000);
    expect("END" in text).toBe(true);
    expect(readDisk(text, {}).percent).toBe(50);
    // One run waits for the share, nothing after it does.
    expect(calls.filter((call) => !call.includes("--"))).toEqual(["-TkP"]);
    expect(calls.some((call) => call.includes("/mnt/dead"))).toBe(false);
  });

  it("leaves no df running on the host", () => {
    run(linux());

    const pids = readFileSync(join(dir, "pids"), "utf8").trim().split("\n");
    expect(pids.filter(running)).toEqual([]);
  });

  it("is not started again while an earlier df is still stuck", () => {
    const stat = join(dir, "stat");
    writeFileSync(stat, "4242 (df) D 1 4242 4242 0 -1\n");
    const script = linux().replace("' /proc/[0-9]*/stat &&", `' ${stat} &&`);
    expect(script).toContain(stat);

    const { text, calls } = run(script);

    expect(calls.every((call) => call.includes("--"))).toBe(true);
    expect(readDisk(text, {}).percent).toBe(50);
  });

  it("answers from what FreeBSD already knows", () => {
    tool("ps", "true");
    const script = buildBsdScript({
      platform: "freebsd",
      parts: new Set(),
      facts: new Set(),
    });

    const { text, ms } = run(script);

    expect(ms).toBeLessThan(10_000);
    expect(text.DF).toContain("/dev/sda1");
  });
});

describe("the disk of a container", () => {
  it("is its overlay root, not a file mounted into it", () => {
    const disk = readDisk(
      {
        DF: `Filesystem Type 1024-blocks Used Available Capacity Mounted on
overlay overlay 1000 100 900 10% /
/dev/sda ext4 1000 900 100 90% /etc/hosts
overlay overlay 1000 100 900 10% /var/lib/docker/overlay2/a/merged`,
      },
      {},
    );

    expect(disk.mount).toBe("/");
    expect(disk.filesystems.map((fs) => fs.mount)).toEqual(["/", "/etc/hosts"]);
  });
});

describe("sign ins on a host without last", () => {
  it("say so instead of an empty list", () => {
    expect(readLogins({ NOLAST: "", LAST: "" }).noRecords).toBe(true);
    expect(readLogins({ LAST: "" }).noRecords).toBeUndefined();
  });
});

describe("disk percent", () => {
  it("is the one df shows, without the blocks reserved for root", () => {
    // df says 100% here: nothing is left for anyone but root.
    const full = readDisk(
      {
        DF: "/dev/sda1 ext4 1000 950 0 100% /",
        DFI: "/dev/sda1 1000 131 869 14% /",
      },
      {},
    );
    expect(full.percent).toBe(100);
    expect(full.inodesPercent).toBe(14);

    const some = readDisk({ DF: "/dev/sda1 ext4 630 82 520 14% /" }, {});
    expect(some.percent).toBe(14);
  });
});

describe("a very old kernel", () => {
  it("still has memory numbers without MemAvailable", () => {
    const meminfo =
      "MemTotal: 1000 kB\nMemFree: 100 kB\nBuffers: 50 kB\nCached: 250 kB\n";

    expect(readMemory(meminfo).percent).toBe(60);
    const live = parseLive(
      ["cpu 1 0 1 8", meminfo, "0 0 0\n1 1", "", "4096", ""].join("\n@@\n"),
      undefined,
    );
    expect(live.sample.memUsedKb).toBe(600);
  });
});

describe("a host whose clock runs ahead", () => {
  it("keeps its sign in tries in this year", () => {
    const now = new Date("2026-06-10T09:00:00Z");
    expect(logTime("Jun 10 11:00:00 h sshd: x", "+0000", now)).toBe(
      "2026-06-10T11:00:00.000Z",
    );
    expect(logTime("Dec 31 11:00:00 h sshd: x", "+0000", now)).toBe(
      "2025-12-31T11:00:00.000Z",
    );
  });
});
