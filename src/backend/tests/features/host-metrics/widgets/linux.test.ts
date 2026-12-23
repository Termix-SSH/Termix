import { execFileSync, spawnSync } from "node:child_process";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "ssh2";
import type { MetricsNeeds } from "../../../../features/host-metrics/widgets/facts.js";

/** Runs the command like the host would and counts the channels. */
const channels = vi.hoisted(
  () => [] as Array<{ command: string; stdin: string }>,
);
const answer = vi.hoisted(() => ({
  run: null as null | ((stdin: string) => string),
}));
vi.mock("../../../../hosts/commands.js", () => ({
  execCommand: vi.fn(
    async (_client: unknown, command: string, _ms: number, stdin = "") => {
      channels.push({ command, stdin });
      if (answer.run) return { stdout: answer.run(stdin), stderr: "", code: 0 };
      const result = spawnSync("sh", ["-c", command], {
        input: stdin,
        encoding: "utf8",
        maxBuffer: 1 << 26,
      });
      return { stdout: result.stdout, stderr: result.stderr, code: 0 };
    },
  ),
  execPowerShell: vi.fn(),
}));

const { collectUnix } =
  await import("../../../../features/host-metrics/widgets/index.js");
const { createMetricsState } =
  await import("../../../../features/host-metrics/state.js");

function target(needs: MetricsNeeds, state = createMetricsState()) {
  return {
    client: {} as Client,
    hostId: 7,
    needs,
    groups: ["cpu", "memory", "disk", "network", "processes"] as never,
    state,
    excludedMounts: [],
    monitoredMounts: [],
  };
}

const onLinux = process.platform === "linux";

beforeEach(() => {
  channels.length = 0;
  answer.run = null;
});

describe.runIf(onLinux)("one command per poll", () => {
  it("reads every card over one channel", { timeout: 60_000 }, async () => {
    const sample = await collectUnix(target(null));
    expect(channels).toHaveLength(1);
    expect(sample?.system.kernel).toBe(
      execFileSync("uname", ["-r"], { encoding: "utf8" }).trim(),
    );
    expect(sample?.memory.totalGiB).toBeGreaterThan(0);
    expect(sample?.disk.percent).not.toBeNull();
    expect(sample?.processes.total).toBeGreaterThan(0);
    expect(sample?.processes.top.length).toBeGreaterThan(0);
    expect(sample?.cpu.cores).toBeGreaterThan(0);
  });

  it("works out rates from two polls", { timeout: 60_000 }, async () => {
    const state = createMetricsState();
    expect((await collectUnix(target(new Set(), state)))?.cpu.percent).toBe(
      null,
    );
    const second = await collectUnix(target(new Set(), state));
    expect(second?.cpu.percent).toEqual(expect.any(Number));
    expect(channels).toHaveLength(2);
    expect(channels[1].stdin).not.toMatch(/^\s*sleep /m);
  });

  it("passes a check of the shell", () => {
    execFileSync("sh", ["-n"], {
      input: `${channels.map((c) => c.stdin).join("\n")}\n`,
    });
  });
});

describe("what a poll leaves out", () => {
  const basic = `
@@OS
Linux
@@STAT
cpu  100 0 100 800 0 0 0 0 0 0
@@MEM
MemTotal: 1000 kB
MemAvailable: 500 kB
SwapTotal: 100 kB
SwapFree: 75 kB
@@UPTIME
500.0 1
@@CORES
2
@@KERNEL
6.1.0-9-amd64
@@UPDATES
pending=4
security=1
kernel=6.1.0-9-amd64
@@DF
Filesystem Type 1024-blocks Used Available Capacity Mounted on
/dev/sda1 ext4 1000 250 750 25% /
@@DFI
Filesystem Inodes IUsed IFree IUse% Mounted on
/dev/sda1 1000 910 90 91% /
@@END`;
  const script = () => channels.at(-1)!.stdin;

  it("runs no collector that nothing shows", async () => {
    answer.run = () => basic;
    const sample = await collectUnix(target(new Set()));
    for (const tool of [
      "/cmdline",
      "thermal_zone",
      "nvidia-smi",
      "ss -tulnp",
      "last -n",
      "ufw",
      "lsblk",
      "apt-get",
      "df -iP",
    ])
      expect(script()).not.toContain(tool);
    expect(sample).toMatchObject({
      memory: { percent: 50 },
      swap: { percent: 25 },
      disk: { percent: 25 },
      processes: { total: null, top: [] },
      ports: { source: "none", ports: [] },
    });
    expect(sample?.updates).toBeUndefined();
  });

  it.each([
    ["processes", "/cmdline"],
    ["temperature", "thermal_zone"],
    ["gpu", "nvidia-smi"],
    ["ports", "ss -tulnp"],
    ["login_stats", "last -n"],
    ["firewall", "ufw"],
    ["disk", "df -iP"],
  ])("runs the %s collector for its card alone", async (card, tool) => {
    answer.run = () => basic;
    await collectUnix(target(new Set([card])));
    expect(script()).toContain(tool);
  });

  it("reads inodes next to disk use", async () => {
    answer.run = () => basic;
    const sample = await collectUnix(target(new Set(["disk"])));
    expect(sample?.disk).toMatchObject({ percent: 25, inodesPercent: 91 });
  });

  it("reads slow facts once and keeps them", async () => {
    answer.run = () => basic;
    const state = createMetricsState();
    const needs = new Set(["ports", "updates"]);
    await collectUnix(target(needs, state));
    expect(script()).toContain("ss -tulnp");
    // The first sample is quick, the updates come with the next one.
    expect(script()).not.toContain("apt-get");
    expect(state.facts.updatesWaiting(7, needs)).toBe(true);

    const second = await collectUnix(target(needs, state));
    expect(script()).not.toContain("ss -tulnp");
    expect(script()).toContain("apt-get");
    expect(second?.updates).toMatchObject({
      pending: 4,
      security: 1,
      rebootNeeded: false,
    });
    expect(second?.cpu.cores).toBe(2);
    expect(state.facts.updatesWaiting(7, needs)).toBe(false);

    const third = await collectUnix(target(needs, state));
    expect(script()).not.toContain("apt-get");
    expect(third?.updates?.pending).toBe(4);
  });

  it("sends the sudo password on stdin and only for the firewall", async () => {
    answer.run = () => basic;
    const state = createMetricsState();
    const host = {
      ...target(new Set(["firewall"]), state),
      sudoPassword: "hunter2",
    };
    await collectUnix(host);
    expect(channels[0].command).not.toContain("hunter2");
    expect(channels[0].stdin.split("\n")[0]).toBe("hunter2");
    await collectUnix(host);
    expect(channels[1].stdin).not.toContain("hunter2");
  });

  it("leaves a Mac and a host without sh to other collectors", async () => {
    const state = createMetricsState();
    answer.run = () => "\n@@OS\nDarwin\n";
    expect(await collectUnix(target(null, state))).toBeNull();
    expect(state.facts.get(7).platform).toBe("darwin");
    answer.run = () => "'sh' is not recognized as a command";
    expect(await collectUnix(target(null))).toBeNull();
  });

  it("fails instead of guessing when a known host sends nothing", async () => {
    const state = createMetricsState();
    answer.run = () => basic;
    await collectUnix(target(new Set(), state));
    answer.run = () => "";
    await expect(collectUnix(target(new Set(), state))).rejects.toThrow(
      "sent no metrics",
    );
  });
});
