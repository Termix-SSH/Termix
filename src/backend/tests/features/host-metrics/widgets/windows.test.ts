import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "ssh2";
import type { MetricsNeeds } from "../../../../features/host-metrics/widgets/facts.js";

const host = vi.hoisted(() => ({
  scripts: [] as string[],
  stdout: "",
}));
vi.mock("../../../../hosts/commands.js", () => ({
  execCommand: vi.fn(),
  execPowerShell: vi.fn(async (_client: unknown, script: string) => {
    host.scripts.push(script);
    return { stdout: host.stdout, stderr: "", code: 0 };
  }),
}));

const { collectWindows } =
  await import("../../../../features/host-metrics/widgets/index.js");
const { readWindowsPorts, readWindowsFirewall, readWindowsTemperature } =
  await import("../../../../features/host-metrics/widgets/windows.js");
const { createMetricsState } =
  await import("../../../../features/host-metrics/state.js");

/** Saved from Windows 11 and Windows PowerShell 5.1, with names changed. */
const fixture = readFileSync(
  new URL("./fixtures/windows-11.txt", import.meta.url),
  "utf8",
).replace(/\n/g, "\r\n");

function target(needs: MetricsNeeds = null, state = createMetricsState()) {
  return {
    client: {} as Client,
    hostId: 3,
    needs,
    groups: ["cpu", "memory", "disk", "network"] as never,
    state,
    excludedMounts: [],
    monitoredMounts: [],
  };
}

beforeEach(() => {
  host.scripts.length = 0;
  host.stdout = fixture;
});

describe("a Windows sample", () => {
  it("reads every card from one script", async () => {
    const sample = await collectWindows(target());
    expect(host.scripts).toHaveLength(1);
    expect(sample.system).toEqual({
      hostname: "DESKTOP-TEST",
      os: "Microsoft Windows 11 Enterprise",
      kernel: "10.0.26300.0",
      arch: "AMD64",
      platform: "windows",
    });
    expect(sample.uptime.formatted).toBe("0d 6h 4m");
    expect(sample.cpu).toMatchObject({ percent: 12, cores: 16, load: null });
    expect(sample.cpu.details).toMatchObject({
      model: "AMD Ryzen 7 9800X3D 8-Core Processor",
      processes: 366,
      threads: 5803,
      handles: 188330,
    });
    expect(sample.memory.totalGiB).toBe(31.1);
    expect(sample.swap).toMatchObject({
      totalBytes: 16384 * 1024 * 1024,
      usedBytes: 263 * 1024 * 1024,
    });
    expect(sample.disk).toMatchObject({ mount: "C:", percent: 78 });
    // The adapter with a gateway is first.
    expect(sample.network.interfaces[0]).toMatchObject({
      name: "Ethernet",
      ip: "192.168.1.20",
      state: "UP",
      rxRateBps: null,
    });
    expect(sample.processes).toMatchObject({ total: 366, running: null });
    expect(sample.processes.top[0]).toMatchObject({
      pid: "21792",
      user: "alex",
      cpu: "108.3",
      mem: "3.8",
    });
    expect(sample.ports.ports[0]).toEqual({
      protocol: "tcp",
      localAddress: "0.0.0.0",
      localPort: 22,
      state: "LISTEN",
      pid: 6444,
      process: "sshd.exe",
    });
    expect(sample.ports.ports.filter((p) => p.protocol === "tcp")).toHaveLength(
      6,
    );
    expect(sample.firewall).toMatchObject({
      type: "windows",
      status: "active",
    });
    expect(sample.firewall.chains.map((c) => [c.policy, c.ruleCount])).toEqual([
      ["DROP", 379],
      ["DROP", 617],
      ["ACCEPT", 576],
    ]);
    expect(sample.temperature.source).toBe("none");
    expect(sample.unavailable).toEqual({ temperature: "no_sensor" });
    expect(sample.gpu.source).toBe("nvidia-smi");
    expect(sample.gpu.gpus.map((g) => [g.index, g.name])).toEqual([
      [0, "NVIDIA GeForce RTX 3070"],
      [1, "AMD Radeon(TM) Graphics"],
    ]);
    expect(sample.gpu.gpus[1]).toMatchObject({
      utilizationPercent: 0,
      memoryTotalMiB: 486,
      temperatureCelsius: null,
    });
    expect(sample.gpu.processes).toHaveLength(3);
    // One per sign in, although an administrator's is logged twice.
    expect(sample.login_stats.recentLogins).toHaveLength(5);
    expect(sample.login_stats.recentLogins[0]).toEqual({
      user: "alex",
      ip: "100.64.0.2",
      time: "2026-12-24T00:15:10Z",
      status: "success",
    });
    expect(sample.login_stats.recentLogins[3].ip).toBe("local");
    expect(sample.login_stats.failedLogins.map((l) => [l.user, l.ip])).toEqual([
      ["admin", "203.0.113.9"],
      ["alex", "192.168.1.30"],
    ]);
  });

  it("keeps the slow facts and works out rates on the next poll", async () => {
    const state = createMetricsState();
    const first = await collectWindows(target(null, state));
    // Slow, so the first poll leaves it out.
    expect(host.scripts[0]).not.toContain("Microsoft.Update.Session");
    expect(first.updates).toBeUndefined();

    host.stdout = fixture.replace('"rx":1313886559', '"rx":1313986559');
    state.rateSamples.network.counters.get(3)!.timestamp -= 10_000;
    state.facts.get(3).at = {
      ports: Date.now(),
      firewall: Date.now(),
      login_stats: Date.now(),
    };
    const second = await collectWindows(target(null, state));
    expect(host.scripts[1]).not.toContain("netstat.exe");
    expect(host.scripts[1]).toContain("Microsoft.Update.Session");
    expect(second.updates).toMatchObject({
      pending: 0,
      security: 0,
      rebootNeeded: false,
    });
    expect(second.ports.ports.length).toBeGreaterThan(0);
    expect(second.firewall.status).toBe("active");
    expect(second.network.interfaces[0].rxRateBps).toBeGreaterThan(9000);
  });

  it("only asks for what is shown", async () => {
    await collectWindows(target(new Set()));
    for (const part of [
      "netstat.exe",
      "FirewallPolicy",
      "MSAcpi",
      "OpenSSH/Operational",
      "nvidia-smi",
      "'processes'",
    ])
      expect(host.scripts[0]).not.toContain(`$WANT = @(${part}`);
    expect(host.scripts[0]).toContain("$WANT = @()");
    expect(host.scripts[0]).not.toContain("netstat.exe");
    expect(host.scripts[0]).not.toContain("MSAcpi");
    expect(host.scripts[0]).not.toContain("nvidia-smi");
  });

  it("says what a normal user can't read", async () => {
    host.stdout = fixture
      .replace('{"refused":false}', '{"refused":true}')
      .replace(
        /@@LOGINS\r\n.*\r\n/,
        '@@LOGINS\r\n{"ssh":null,"refused":true}\r\n',
      );
    const sample = await collectWindows(target());
    expect(sample.unavailable).toEqual({
      temperature: "needs_admin",
      login_stats: "needs_admin",
    });
  });

  it("fails when the script sends nothing", async () => {
    host.stdout = "";
    await expect(collectWindows(target())).rejects.toThrow(
      "The host sent no metrics",
    );
  });

  it("reads netstat in any language", () => {
    const ports = readWindowsPorts(
      "Aktive Verbindungen\n  TCP    0.0.0.0:3389   0.0.0.0:0   ABH\u00d6REN   12\n  TCP    10.0.0.2:3389   10.0.0.9:5   HERGESTELLT   12",
      "12 svchost.exe",
    );
    expect(ports.ports).toEqual([
      {
        protocol: "tcp",
        localAddress: "0.0.0.0",
        localPort: 3389,
        state: "LISTEN",
        pid: 12,
        process: "svchost.exe",
      },
    ]);
  });

  it("tells a firewall that is off or unknown apart", () => {
    const off = { name: "Public", enabled: false, block: true, rules: 4 };
    expect(readWindowsFirewall({ profiles: [off] }).status).toBe("inactive");
    expect(readWindowsFirewall({ profiles: [off] }).chains[0].policy).toBe(
      "OFF",
    );
    expect(
      readWindowsFirewall({ profiles: [{ ...off, enabled: null }] }).status,
    ).toBe("unknown");
    expect(readWindowsFirewall(null).type).toBe("none");
  });

  it("turns thermal zones into degrees", () => {
    expect(
      readWindowsTemperature({
        zones: [
          { name: "ACPI\\ThermalZone\\TZ00_0", kelvin10: 3182 },
          { name: "ACPI\\ThermalZone\\TZ01_0", kelvin10: 0 },
        ],
      }),
    ).toMatchObject({
      source: "wmi",
      highestCelsius: 45.1,
      sensors: [{ label: "TZ00", celsius: 45.1 }],
    });
  });
});

describe("a Windows login that WMI refuses", () => {
  it("asks once and says why there is no swap", async () => {
    const login = target();
    host.stdout = fixture
      .replace("@@CPU", '@@WMI\r\n{"allowed":false}\r\n@@CPU')
      .replace(/"pagefile":(\[[^\]]*\]|\{[^}]*\}),?/, "");

    const sample = await collectWindows(login);
    expect(sample.swap).toBeNull();
    expect(sample.unavailable).toMatchObject({ swap: "needs_admin" });
    expect(host.scripts[0]).toContain("$WMI = $null");

    await collectWindows(login);
    expect(host.scripts[1]).toContain("$WMI = $false");
  });
});
