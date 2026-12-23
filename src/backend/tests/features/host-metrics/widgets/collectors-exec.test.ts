import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "ssh2";

const outputs = vi.hoisted(() => ({
  shell: [] as Array<[string, string]>,
  ps: "" as string,
  fail: false,
}));

vi.mock("../../../../hosts/commands.js", () => ({
  execCommand: vi.fn(async (_client: unknown, command: string) => {
    if (outputs.fail) throw new Error("channel closed");
    const hit = outputs.shell.find(([match]) => command.includes(match));
    return { stdout: hit ? hit[1] : "", stderr: "", code: 0 };
  }),
  execPowerShell: vi.fn(async () => {
    if (outputs.fail) throw new Error("channel closed");
    return { stdout: outputs.ps, stderr: "", code: 0 };
  }),
}));

import { readPorts } from "../../../../features/host-metrics/widgets/ports-collector.js";
import { readLogins } from "../../../../features/host-metrics/widgets/login-stats-collector.js";
import {
  collectUptimeMetrics,
  readUptime,
} from "../../../../features/host-metrics/widgets/uptime-collector.js";
import {
  collectCpuMetrics,
  readCpu,
} from "../../../../features/host-metrics/widgets/cpu-collector.js";
import {
  collectMemoryMetrics,
  readMemory,
} from "../../../../features/host-metrics/widgets/memory-collector.js";
import {
  collectNetworkMetrics,
  createNetworkSamples,
  readNetwork,
} from "../../../../features/host-metrics/widgets/network-collector.js";
import { readProcesses } from "../../../../features/host-metrics/widgets/processes-collector.js";
import { readSystem } from "../../../../features/host-metrics/widgets/system-collector.js";

const client = {} as Client;

beforeEach(() => {
  outputs.shell = [];
  outputs.ps = "";
  outputs.fail = false;
});

describe("readPorts", () => {
  it("reads ss output with process names", () => {
    const result = readPorts({
      SS: [
        "Netid State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process",
        'tcp   LISTEN 0      128    0.0.0.0:22         0.0.0.0:*         users:(("sshd",pid=812,fd=3))',
        "udp   UNCONN 0      0      [::]:53            [::]:*",
        "icmp  x 0 0 1.2.3.4:1 x",
        "tcp   LISTEN 0 0 noport x",
      ].join("\n"),
    });
    expect(result.source).toBe("ss");
    expect(result.ports).toEqual([
      {
        protocol: "tcp",
        localAddress: "0.0.0.0",
        localPort: 22,
        state: "LISTEN",
        pid: 812,
        process: "sshd",
      },
      {
        protocol: "udp",
        localAddress: "::",
        localPort: 53,
        state: undefined,
      },
    ]);
  });

  it("reads netstat on hosts without ss", () => {
    const result = readPorts({
      NETSTAT: [
        "Proto Recv-Q Send-Q Local Address Foreign Address State PID/Program name",
        "tcp        0      0 0.0.0.0:443     0.0.0.0:*     LISTEN      901/nginx",
        "udp        0      0 0.0.0.0:68      0.0.0.0:*                 77/dhclient",
        "raw 0 0 0.0.0.0:1 x",
      ].join("\n"),
    });
    expect(result.source).toBe("netstat");
    expect(result.ports.map((p) => [p.localPort, p.process])).toEqual([
      [68, "dhclient"],
      [443, "nginx"],
    ]);
    expect(result.ports[1].state).toBe("LISTEN");
  });

  it("reports none when neither tool answers", () => {
    expect(readPorts({})).toEqual({ source: "none", ports: [] });
    expect(readPorts({ NETSTAT: "" })).toEqual({ source: "none", ports: [] });
  });
});

describe("readLogins", () => {
  const now = new Date("2026-01-02T12:00:00Z");

  it("reads last lines in UTC and failed passwords in the host's zone", () => {
    const stats = readLogins(
      {
        LAST: [
          "root     pts/0        10.0.0.9         Mon Dec  7 10:00:00 2026 - Mon Dec  7 11:00:00 2026  (01:00)",
          "luke     tty1         :0               Tue Dec  8 09:00:00 2026   still logged in",
          "short line",
        ].join("\n"),
        ZONE: "-0600",
        FAILED: [
          "Jan  2 03:04:05 host sshd[1]: Failed password for invalid user admin from 192.0.2.7 port 22 ssh2",
          "Dec 31 23:00:00 host sshd[1]: Failed password for bob from 2001:db8::7 port 22 ssh2",
          "2026-01-01T10:00:00.5+01:00 host sshd[1]: Failed password for eve from 192.0.2.8 port 22 ssh2",
          "garbage without a date",
        ].join("\n"),
      },
      now,
    );
    expect(stats.recentLogins).toMatchObject([
      { user: "root", ip: "10.0.0.9", time: "2026-12-07T10:00:00.000Z" },
      { user: "luke", ip: "local", time: "2026-12-08T09:00:00.000Z" },
    ]);
    expect(stats.failedLogins).toMatchObject([
      { user: "admin", ip: "192.0.2.7", time: "2026-01-02T09:04:05.000Z" },
      // After today, so it is from last year.
      { user: "bob", ip: "2001:db8::7", time: "2026-01-01T05:00:00.000Z" },
      { user: "eve", ip: "192.0.2.8", time: "2026-01-01T09:00:00.500Z" },
      { user: "unknown", ip: "unknown", time: "unknown" },
    ]);
    expect(stats.totalLogins).toBe(2);
    expect(stats.uniqueIPs).toBe(4);
  });

  it("is empty without any output", () => {
    expect(readLogins({})).toEqual({
      recentLogins: [],
      failedLogins: [],
      totalLogins: 0,
      uniqueIPs: 0,
    });
  });
});

describe("readProcesses", () => {
  it("joins counts, rows, command lines and user names", () => {
    const result = readProcesses({
      COUNTS: "120 300 2",
      TOP: "42\t12.5\t1.0\troot\tnode\n9\t0.0\t0.0\t#1001\tkworker/0:1",
      ARGS: "==> /proc/42/cmdline <==\nnode server.js --port 1 \n==> /proc/9/cmdline <==\n\n==> /dev/null <==",
      USERS: "ldapuser:x:1001:1001::/home/l:/bin/sh",
    });
    expect(result).toMatchObject({ total: 120, running: 2 });
    expect(result.top).toEqual([
      {
        pid: "42",
        user: "root",
        cpu: "12.5",
        mem: "1",
        command: "node server.js --port 1",
      },
      {
        pid: "9",
        user: "ldapuser",
        cpu: "0",
        mem: "0",
        command: "[kworker/0:1]",
      },
    ]);
  });

  it("falls back to ps where /proc has no processes", () => {
    const result = readProcesses({
      PS: "USER PID %CPU %MEM VSZ RSS TTY STAT START TIME COMMAND\nroot 1 0.5 0.1 1 1 ? Ss 10:00 0:01 /sbin/init",
    });
    expect(result.top[0]).toMatchObject({ pid: "1", command: "/sbin/init" });
  });

  it("has no numbers when nothing was read", () => {
    expect(readProcesses({})).toEqual({ total: null, running: null, top: [] });
  });
});

describe("readSystem", () => {
  it("takes the quotes off the system name", () => {
    expect(
      readSystem({
        HOSTNAME: "web1",
        KERNEL: "6.1.0",
        OSNAME: 'PRETTY_NAME="Debian GNU/Linux 12"',
      }),
    ).toEqual({ hostname: "web1", kernel: "6.1.0", os: "Debian GNU/Linux 12" });
    expect(readSystem({})).toEqual({ hostname: null, kernel: null, os: null });
  });
});

describe("collectUptimeMetrics", () => {
  it("reads Linux uptime from /proc", () => {
    expect(readUptime("93784.5 1000.0").formatted).toBe("1d 2h 3m");
    expect(readUptime("")).toEqual({ seconds: null, formatted: null });
  });

  it("reads macOS and Windows uptime", async () => {
    outputs.shell = [
      ["kern.boottime", `{ sec = ${Math.floor(Date.now() / 1000) - 3600} }`],
    ];
    outputs.ps = '{"seconds":90061}';
    expect((await collectUptimeMetrics(client, "darwin")).formatted).toMatch(
      /^0d [01]h/,
    );
    expect((await collectUptimeMetrics(client, "windows")).formatted).toBe(
      "1d 1h 1m",
    );
  });

  it("returns nulls when every platform fails", async () => {
    outputs.fail = true;
    for (const platform of ["darwin", "windows"] as const) {
      expect(await collectUptimeMetrics(client, platform)).toEqual({
        seconds: null,
        formatted: null,
      });
    }
  });
});

describe("collectCpuMetrics", () => {
  it("computes Linux percent from the previous sample", () => {
    const samples = new Map();
    const text = {
      stat: "cpu  100 0 100 800 0 0 0 0 0 0\ncpu0 1 2 3",
      load: "0.50 0.40 0.30 1/200 999",
      cores: "4",
    };
    expect(readCpu(text, 1, samples)).toEqual({
      percent: null,
      cores: 4,
      load: [0.5, 0.4, 0.3],
    });
    text.stat = "cpu  150 0 150 900 0 0 0 0 0 0";
    expect(readCpu(text, 1, samples).percent).toBe(50);
    // A container without its own counters keeps the rest.
    expect(readCpu({ load: text.load }, 1, samples)).toEqual({
      percent: null,
      cores: null,
      load: [0.5, 0.4, 0.3],
    });
  });

  it("reads macOS and Windows CPU", async () => {
    outputs.shell = [
      ["top -l 1", "Processes: 1\nCPU usage: 10.0% user, 5.0% sys, 85.0% idle"],
      ["hw.ncpu", "8"],
      ["vm.loadavg", "{ 1.25 1.50 1.75 }"],
    ];
    outputs.ps = '{"cpu":42,"cores":16}';
    expect(await collectCpuMetrics(client, "darwin")).toEqual({
      percent: 15,
      cores: 8,
      load: [1.25, 1.5, 1.75],
    });
    expect(await collectCpuMetrics(client, "windows")).toEqual({
      percent: 42,
      cores: 16,
      load: null,
    });
  });

  it("returns nulls when collection fails", async () => {
    outputs.fail = true;
    for (const platform of ["darwin", "windows"] as const) {
      const result = await collectCpuMetrics(client, platform, 2);
      expect(result.percent).toBeNull();
      expect(result.load).toBeNull();
    }
  });
});

describe("collectMemoryMetrics", () => {
  it("reads Linux memory from /proc", () => {
    expect(
      readMemory("MemTotal: 8388608 kB\nMemAvailable: 4194304 kB\n"),
    ).toEqual({ percent: 50, usedGiB: 4, totalGiB: 8 });
    expect(readMemory("")).toEqual({
      percent: null,
      usedGiB: null,
      totalGiB: null,
    });
  });

  it("reads macOS and Windows memory", async () => {
    outputs.shell = [
      [
        "vm_stat",
        [
          "Mach Virtual Memory Statistics: (page size of 4096 bytes)",
          "Pages active:                         262144.",
          "Pages wired down:                     262144.",
          "Pages occupied by compressor:         0.",
        ].join("\n"),
      ],
      ["hw.memsize", String(8 * 1024 ** 3)],
    ];
    outputs.ps = '{"total":8388608,"free":2097152}';
    expect(await collectMemoryMetrics(client, "darwin")).toEqual({
      percent: 25,
      usedGiB: 2,
      totalGiB: 8,
    });
    expect(await collectMemoryMetrics(client, "windows")).toEqual({
      percent: 75,
      usedGiB: 6,
      totalGiB: 8,
    });
  });

  it("returns nulls when collection fails", async () => {
    outputs.fail = true;
    for (const platform of ["darwin", "windows"] as const) {
      expect(await collectMemoryMetrics(client, platform)).toEqual({
        percent: null,
        usedGiB: null,
        totalGiB: null,
      });
    }
  });
});

describe("collectNetworkMetrics", () => {
  it("joins Linux addresses, link states and counters into rates", () => {
    const samples = createNetworkSamples();
    const netdev = (rx: number, tx: number) =>
      `h1\nh2\n  eth0: ${rx} 1 0 0 0 0 0 0 ${tx} 2 0 0 0 0 0 0\n    lo: 1 1 0 0 0 0 0 0 1 1 0 0 0 0 0 0`;
    const text = {
      addrs: "eth0 10.0.0.2/24\neth0 fe80::1/64",
      states: "1 lo unknown\n3 wg0 down\n2 eth0 up",
      netdev: netdev(1000, 2000),
    };
    expect(readNetwork(text, 3, samples, 1000).interfaces).toEqual([
      {
        name: "eth0",
        ip: "10.0.0.2",
        state: "UP",
        rxBytes: "1000",
        txBytes: "2000",
        rxRateBps: null,
        txRateBps: null,
      },
      {
        name: "wg0",
        ip: "",
        state: "DOWN",
        rxBytes: null,
        txBytes: null,
        rxRateBps: null,
        txRateBps: null,
      },
    ]);
    text.netdev = netdev(3000, 6000);
    expect(readNetwork(text, 3, samples, 3000).interfaces[0]).toMatchObject({
      rxRateBps: 1000,
      txRateBps: 2000,
    });
  });

  it("uses proc counters alone when ip and /sys are missing", () => {
    const result = readNetwork(
      { netdev: "h1\nh2\n  ens3: 5 1 0 0 0 0 0 0 6 2 0 0 0 0 0 0" },
      3,
      createNetworkSamples(),
    );
    expect(result.interfaces.map((i) => [i.name, i.state])).toEqual([
      ["ens3", "UNKNOWN"],
    ]);
  });

  it("reads macOS and Windows adapters with rates on the second poll", async () => {
    vi.useFakeTimers();
    try {
      const samples = createNetworkSamples();
      outputs.shell = [
        [
          "ifconfig -a",
          "en0: flags=8863<UP,RUNNING> mtu 1500\n\tinet 192.168.1.5 netmask 0xffffff00",
        ],
        [
          "netstat -ib",
          "Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll\nen0 1500 <Link#4> ac:de:48:00:11:22 1 0 1000 1 0 2000 0",
        ],
      ];
      outputs.ps =
        '[{"name":"Ethernet","ip":"10.0.0.5","state":"UP","rx":100,"tx":200}]';
      const mac1 = await collectNetworkMetrics(client, "darwin", 4, samples);
      const win1 = await collectNetworkMetrics(client, "windows", 4, samples);
      expect(mac1.interfaces[0]).toMatchObject({
        name: "en0",
        ip: "192.168.1.5",
        rxBytes: "1000",
        rxRateBps: null,
      });
      expect(win1.interfaces[0]).toMatchObject({
        name: "Ethernet",
        rxBytes: "100",
        rxRateBps: null,
      });
      vi.advanceTimersByTime(1000);
      outputs.shell[1][1] = outputs.shell[1][1].replace(
        "1000 1 0 2000",
        "1500 1 0 2600",
      );
      outputs.ps =
        '[{"name":"Ethernet","ip":"10.0.0.5","state":"UP","rx":300,"tx":500}]';
      const mac2 = await collectNetworkMetrics(client, "darwin", 4, samples);
      const win2 = await collectNetworkMetrics(client, "windows", 4, samples);
      expect(mac2.interfaces[0]).toMatchObject({
        rxRateBps: 500,
        txRateBps: 600,
      });
      expect(win2.interfaces[0]).toMatchObject({
        rxRateBps: 200,
        txRateBps: 300,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns no interfaces when every command fails", async () => {
    outputs.fail = true;
    for (const platform of ["darwin", "windows"] as const) {
      expect(await collectNetworkMetrics(client, platform)).toEqual({
        interfaces: [],
      });
    }
  });
});
