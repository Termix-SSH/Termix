import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "ssh2";
import type { MetricsNeeds } from "../../../../features/host-metrics/widgets/facts.js";

const host = vi.hoisted(() => ({
  sent: [] as { command: string; stdin: string }[],
  stdout: "",
}));
vi.mock("../../../../hosts/commands.js", () => ({
  execCommand: vi.fn(
    async (
      _client: unknown,
      command: string,
      _timeout: number,
      stdin: string,
    ) => {
      host.sent.push({ command, stdin });
      return { stdout: host.stdout, stderr: "", code: 0 };
    },
  ),
}));

const { collectBsd } =
  await import("../../../../features/host-metrics/widgets/index.js");
const bsd = await import("../../../../features/host-metrics/widgets/bsd.js");
const { buildBsdScript } =
  await import("../../../../hosts/scripts/sample-bsd.js");
const { createMetricsState } =
  await import("../../../../features/host-metrics/state.js");

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
/** Saved from FreeBSD 15.2 as root and from a macOS 26 CI runner. */
const freebsd = fixture("freebsd-15.txt");
const mac = fixture("macos-26.txt");

function target(needs: MetricsNeeds = null, sudoPassword?: string) {
  return {
    client: {} as Client,
    hostId: 3,
    needs,
    groups: ["cpu", "memory", "disk", "network"] as (
      "cpu" | "memory" | "disk" | "network"
    )[],
    state: createMetricsState(),
    excludedMounts: [],
    monitoredMounts: [{ path: "/tmp" }],
    sudoPassword,
  };
}

beforeEach(() => {
  host.sent.length = 0;
  host.stdout = freebsd;
});

describe("a FreeBSD sample", () => {
  it("reads every card from one script", async () => {
    const sample = await collectBsd(target(), "freebsd");
    expect(host.sent).toHaveLength(1);
    expect(sample.system).toEqual({
      hostname: "freebsd-test",
      os: "FreeBSD 15.2-RELEASE",
      kernel: "15.2-RELEASE",
      arch: "amd64",
      platform: "freebsd",
    });
    expect(sample.cpu.cores).toBe(2);
    expect(sample.cpu.details).toMatchObject({
      semantics: "freebsd",
      logicalCores: 2,
    });
    expect(sample.cpu.details!.processes).toBe(sample.processes.total);
    expect(sample.cpu.details!.threads).toBeGreaterThan(
      sample.processes.total!,
    );
    expect(sample.memory.totalGiB).toBeGreaterThan(1);
    expect(sample.memory.percent).toBeGreaterThan(0);
    expect(sample.swap).toMatchObject({
      totalBytes: 1024 ** 3,
      usedBytes: 0,
    });
    expect(sample.disk.mount).toBe("/");
    expect(sample.disk.devices!.map((disk) => disk.id)).toEqual(["vtbd0"]);
    expect(sample.network.interfaces).toHaveLength(1);
    expect(sample.network.interfaces[0]).toMatchObject({
      name: "vtnet0",
      ip: "10.0.2.15",
      state: "UP",
    });
    expect(sample.processes.top[0]).toMatchObject({
      pid: expect.stringMatching(/^\d+$/),
      user: expect.any(String),
      command: expect.any(String),
    });
    expect(sample.ports).toMatchObject({ source: "sockstat" });
    expect(sample.ports.ports).toContainEqual(
      expect.objectContaining({ localPort: 22, process: "sshd" }),
    );
    expect(sample.login_stats.recentLogins[0]).toMatchObject({
      user: "alex",
      ip: "10.0.2.2",
    });
    expect(sample.login_stats.failedLogins[0]).toMatchObject({
      user: "nobody",
      ip: "10.0.2.2",
    });
    expect(sample.firewall).toEqual({
      type: "pf",
      status: "active",
      chains: [{ name: "pf", policy: "ON", rules: [], ruleCount: 4 }],
    });
    expect(sample.unavailable).toEqual({ temperature: "no_sensor" });
  });

  it("only sends a sudo password that is one line", async () => {
    await collectBsd(target(null, "secret"), "freebsd");
    await collectBsd(target(null, "two\nlines"), "freebsd");
    expect(host.sent[0].stdin.startsWith("secret\n")).toBe(true);
    expect(host.sent[0].command).not.toContain("secret");
    expect(host.sent[1].stdin.startsWith("\n")).toBe(true);
  });

  it("fails when the host sends nothing", async () => {
    host.stdout = "";
    await expect(collectBsd(target(), "freebsd")).rejects.toThrow(
      "The host sent no metrics",
    );
  });
});

describe("a Mac sample", () => {
  beforeEach(() => {
    host.stdout = mac;
  });

  it("reads every card from one script", async () => {
    const sample = await collectBsd(target(), "darwin");
    expect(sample.system).toMatchObject({
      hostname: "mac-runner.local",
      os: "macOS 26.7.3",
      arch: "arm64",
      platform: "darwin",
    });
    expect(sample.cpu.cores).toBe(3);
    expect(sample.cpu.percent).toBeGreaterThan(0);
    expect(sample.cpu.details).toMatchObject({
      model: "Apple M1 (Virtual)",
      semantics: "darwin",
    });
    expect(sample.cpu.details!.threads).toBeGreaterThan(
      sample.cpu.details!.processes!,
    );
    expect(sample.memory.totalGiB).toBe(7);
    expect(sample.swap).toMatchObject({ totalBytes: 0, percent: null });
    expect(sample.disk.mount).toBe("/System/Volumes/Data");
    expect(sample.disk.filesystems.map((fs) => fs.mount)).toEqual([
      "/",
      "/System/Volumes/Data",
      "/tmp",
    ]);
    expect(sample.network.interfaces[0]).toMatchObject({
      name: "en0",
      state: "UP",
    });
    expect(sample.processes.top.length).toBeGreaterThan(0);
    expect(sample.ports.ports).toContainEqual(
      expect.objectContaining({ protocol: "tcp", localPort: 22 }),
    );
    expect(sample.ports.ports).toContainEqual(
      expect.objectContaining({ process: "replicatord" }),
    );
    expect(sample.login_stats.recentLogins[0]).toMatchObject({
      user: "runner",
      ip: "local",
    });
    expect(sample.firewall).toMatchObject({
      type: "alf",
      status: "inactive",
    });
    expect(sample.gpu.gpus).toEqual([]);
    expect(sample.battery).toBeUndefined();
    expect(sample.unavailable).toEqual({ temperature: "mac_temperature" });
  });
});

describe("BSD readers", () => {
  it("reads temperatures from sysctl", () => {
    const found = bsd.readBsdTemperature(
      "dev.cpu.0.temperature: 45.0C\nhw.acpi.thermal.tz0.temperature: 27.9C\n",
    );
    expect(found.source).toBe("sysctl");
    expect(found.highestCelsius).toBe(45);
    expect(found.sensors).toHaveLength(2);
  });

  it("names graphics cards and skips other devices", () => {
    const cards = bsd.parsePciconf(
      [
        "vgapci0@pci0:1:0:0:\tclass=0x030000 rev=0xa1 vendor=0x10de device=0x2484",
        "    vendor     = 'NVIDIA Corporation'",
        "    device     = 'GA104 [GeForce RTX 3070]'",
        "em0@pci0:2:0:0:\tclass=0x020000 rev=0x00 vendor=0x8086 device=0x10d3",
        "    vendor     = 'Intel Corporation'",
        "vgapci1@pci0:3:0:0:\tclass=0x030000 rev=0x02 vendor=0x1234 device=0x1111",
      ].join("\n"),
    );
    expect(cards).toEqual([
      {
        name: "NVIDIA Corporation GA104 [GeForce RTX 3070]",
        memoryMiB: null,
        nvidia: true,
      },
      { name: "vgapci1", memoryMiB: null, nvidia: false },
    ]);
  });

  it("reads Mac graphics cards", () => {
    const cards = bsd.parseDarwinDisplays(
      JSON.stringify({
        SPDisplaysDataType: [{ sppci_model: "Apple M3 Pro", _name: "gpu" }],
      }),
    );
    expect(cards.map((card) => card.name)).toEqual(["Apple M3 Pro"]);
    expect(bsd.parseDarwinDisplays("not json")).toEqual([]);
  });

  it("reads a battery from pmset and from sysctl", () => {
    expect(
      bsd.readBsdBattery(
        {
          BATTERY:
            "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t83%; charging; 0:40 remaining",
        },
        "darwin",
      ),
    ).toEqual({ percent: 83, charging: true });
    expect(
      bsd.readBsdBattery(
        { SYS: "hw.acpi.acline: 0\nhw.acpi.battery.life: 61" },
        "freebsd",
      ),
    ).toEqual({ percent: 61, charging: false });
    expect(bsd.readBsdBattery({ SYS: "" }, "freebsd")).toBeUndefined();
  });
});

describe("the BSD script", () => {
  const script = (platform: "darwin" | "freebsd") =>
    buildBsdScript({
      platform,
      parts: new Set(["processes", "temperature", "gpu"] as const),
      facts: new Set([
        "ports",
        "login_stats",
        "firewall",
        "gpu_hardware",
        "updates",
      ] as const),
      mounts: ["/it's here"],
      nvidia: { gpus: "index", processes: "pid" },
      disks: true,
    });

  it.each(["darwin", "freebsd"] as const)("parses in sh for %s", (platform) => {
    if (process.platform === "win32") return;
    execFileSync("sh", ["-n"], { input: script(platform) });
  });

  it("asks FreeBSD ps for one column per flag", () => {
    expect(script("freebsd")).toContain("-o pid= -o ppid= -o user=");
  });
});
