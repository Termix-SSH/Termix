import { execSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  BOOTS_SCRIPT,
  HostScriptError,
  NOT_SUDOER_RE,
  OPENRC_ACTIONS,
  SUDO_REFUSED_RE,
  SUDO_WRONG_RE,
  actionScript,
  buildFilesystemList,
  detailScript,
  errLine,
  filterExcludedFilesystems,
  findWorstMountIndex,
  isActiveScript,
  isJournalTime,
  isOpenRcName,
  isUnit,
  isWritableUnitName,
  journalArgs,
  journalScript,
  listUnitsScript,
  liveCmd,
  mergeMonitoredFilesystems,
  openRcActionScript,
  openRcStatusScript,
  parseBoots,
  parseCpuLine,
  parseDetail,
  parseDetect,
  parseDfLines,
  parseEntry,
  parseIsActive,
  parseJournal,
  parseJournalQuery,
  parseLive,
  parseOpenRcList,
  parseSystemdTime,
  parseTimers,
  parseUnitList,
  parseUsage,
  passwordSudoScript,
  requireService,
  requireUnit,
  scriptError,
  scriptShell,
  selectPrimaryFilesystem,
  streamCommand,
  unitType,
  vacuumScript,
  watchdog,
  type DiskFilesystem,
} from "../src/host-scripts/index.js";

const SAMPLE = (cpu: string, procTicks: number, rx: number, up: number) =>
  [
    `cpu  ${cpu}\ncpu0 ${cpu}\ncpu1 ${cpu}\n`,
    "MemTotal:       8000000 kB\nMemFree:        1000000 kB\nMemAvailable:   5000000 kB\nBuffers:         100000 kB\nCached:          900000 kB\nSwapTotal:      2000000 kB\nSwapFree:       1500000 kB\n",
    `0.50 0.25 0.10 1/200 999\n${up} 1000.00\n`,
    `Inter-|   Receive\n face |bytes\n    lo: 100 1 0 0 0 0 0 0 100 1 0 0 0 0 0 0\n  eth0: ${rx} 10 0 0 0 0 0 0 ${rx * 2} 10 0 0 0 0 0 0\n`,
    "4096\n",
    `1\t${procTicks}\t250\t7\tS\t0\tinit\n2\t5\t10\t9\tR\t1\tworker one\n3\tbad\n`,
  ].join("@@\n");

describe("live metrics", () => {
  it("builds the sample command with or without a known page size", () => {
    expect(liveCmd()).toContain('pg="$(getconf PAGESIZE)"');
    expect(liveCmd(16384)).toContain("pg=16384 ");
  });

  it("reads cpu lines and refuses anything else", () => {
    expect(parseCpuLine("cpu 1 2 3 4 5 6 7 8 9 10")).toEqual({
      total: 36,
      idle: 9,
    });
    expect(parseCpuLine("intr 1 2 3")).toBeUndefined();
    expect(parseCpuLine("cpu 1 x")).toBeUndefined();
  });

  it("works out rates, the cpu mix and top processes over two samples", () => {
    const first = parseLive(
      SAMPLE("100 0 100 800 0 0 0 0", 10, 1000, 100),
      undefined,
      1,
    );
    expect(first.sample.cpu).toBeNull();
    expect(first.sample.cpuMix).toBeUndefined();
    expect(first.sample.net).toEqual([
      { name: "eth0", rxBps: null, txBps: null },
    ]);
    expect(first.sample.memUsedKb).toBe(3_000_000);
    expect(first.sample.memCachedKb).toBe(1_000_000);
    expect(first.sample.swapUsedKb).toBe(500_000);
    expect(first.sample.load).toEqual([0.5, 0.25, 0.1]);
    expect(first.sample.coreIds).toEqual(["0", "1"]);
    expect(first.sample.count).toBe(2);
    expect(first.sample.running).toBe(1);
    expect(first.sample.procs[0].memKb).toBe(1000);
    expect(first.sample.netTotals).toEqual({ rx: 1000, tx: 2000 });

    const second = parseLive(
      SAMPLE("150 0 150 900 0 0 0 0", 110, 3000, 102),
      first.next,
      2,
    );
    expect(second.sample.cpu).toBe(50);
    expect(second.sample.cores).toEqual([50, 50]);
    expect(second.sample.cpuMix).toEqual({
      user: 25,
      system: 25,
      iowait: 0,
      steal: 0,
    });
    expect(second.sample.net[0]).toEqual({
      name: "eth0",
      rxBps: 1000,
      txBps: 2000,
    });
    expect(second.sample.procs[0]).toMatchObject({ pid: 1, name: "init" });
    expect(second.sample.procs[0].cpu).toBeGreaterThan(0);

    // A reboot makes uptime go backwards, so rates start again.
    const rebooted = parseLive(
      SAMPLE("10 0 10 90 0 0 0 0", 1, 10, 5),
      second.next,
      3,
    );
    expect(rebooted.sample.cpu).toBeNull();
    expect(rebooted.sample.net[0].rxBps).toBeNull();
  });

  it("says when /proc data is missing", () => {
    expect(() => parseLive("@@\n@@\n@@\n@@\n@@\n", undefined)).toThrow(
      /unavailable/,
    );
  });

  it.runIf(process.platform === "linux")("parses a real sample", () => {
    const run = () => execSync(liveCmd(), { encoding: "utf8" });
    const first = parseLive(run(), undefined);
    const second = parseLive(run(), first.next);
    expect(second.sample.memTotalKb).toBeGreaterThan(0);
    expect(second.sample.count).toBeGreaterThan(0);
    expect(second.next.pageBytes).toBeGreaterThan(0);
  });
});

describe("disks", () => {
  const BYTES = [
    "/dev/sda1 ext4 100 50 50 50% /",
    "/dev/sdb1 xfs 200 180 20 90% /data with space",
    "tmpfs tmpfs 10 1 9 10% /run",
    "/dev/sdc1 ext4 0 0 0 0% /empty",
    "short line",
  ].join("\n");
  const HUMAN = [
    "/dev/sda1 ext4 100K 50K 50K 50% /",
    "/dev/sdb1 xfs 200K 180K 20K 90% /data with space",
  ].join("\n");

  it("reads df rows and leaves pseudo filesystems out", () => {
    const rows = parseDfLines(BYTES);
    expect(rows.map((r) => r.mount)).toEqual([
      "/",
      "/data with space",
      "/empty",
    ]);
    expect(findWorstMountIndex(rows)).toEqual({
      index: 1,
      usedBytes: 180,
      totalBytes: 200,
    });
    expect(findWorstMountIndex([])).toEqual({
      index: -1,
      usedBytes: -1,
      totalBytes: 0,
    });
  });

  it("merges size and human rows by mount point", () => {
    const list = buildFilesystemList(
      parseDfLines(BYTES),
      parseDfLines(HUMAN),
      1024,
    );
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({
      mount: "/data with space",
      percent: 90,
      usedHuman: "180K",
      totalBytes: 200 * 1024,
    });
    const aligned = buildFilesystemList(
      parseDfLines(HUMAN),
      parseDfLines(HUMAN),
    );
    expect(aligned).toEqual([]);
  });

  it("picks the root disk, the macOS data volume, or the fullest one", () => {
    const fs = (mount: string, used: number, total = 100): DiskFilesystem => ({
      filesystem: "d",
      type: "ext4",
      mount,
      percent: used,
      usedHuman: null,
      totalHuman: null,
      availableHuman: null,
      usedBytes: used,
      totalBytes: total,
      availableBytes: total - used,
    });
    expect(selectPrimaryFilesystem([])).toBeNull();
    expect(selectPrimaryFilesystem([fs("/a", 10), fs("/", 5)])?.mount).toBe(
      "/",
    );
    expect(
      selectPrimaryFilesystem([fs("/", 5), fs("/System/Volumes/Data", 1)])
        ?.mount,
    ).toBe("/System/Volumes/Data");
    expect(selectPrimaryFilesystem([fs("/a", 10), fs("/b", 70)])?.mount).toBe(
      "/b",
    );

    const nfs = { ...fs("/mnt/nas", 1), type: "nfs4" };
    expect(filterExcludedFilesystems([fs("/", 1), nfs], null)).toHaveLength(2);
    expect(filterExcludedFilesystems([fs("/", 1), nfs], [" "])).toHaveLength(2);
    expect(
      filterExcludedFilesystems([fs("/", 1), nfs], ["NFS"]).map((f) => f.mount),
    ).toEqual(["/"]);
    expect(
      filterExcludedFilesystems([fs("/", 1), nfs], ["/mnt/nas"]),
    ).toHaveLength(1);

    const merged = mergeMonitoredFilesystems(
      [fs("/", 1)],
      [
        { path: "/", label: " Root " },
        { path: "/srv", label: "Data" },
        { path: " ", label: "skip" },
        { path: "/missing" },
      ],
      [fs("/", 1), fs("/x", 2), fs("/y", 3), null],
    );
    expect(merged.map((f) => [f.mount, f.label])).toEqual([
      ["/", "Root"],
      ["/srv", "Data"],
    ]);
  });
});

describe("journal", () => {
  it("knows journal times", () => {
    for (const ok of ["-5m", "-2h", "2026-01-02", "2026-01-02 03:04", "today"])
      expect(isJournalTime(ok)).toBe(true);
    expect(isJournalTime("next week")).toBe(false);
  });

  it("reads a query and refuses odd filters", () => {
    const query = parseJournalQuery({
      unit: ["ssh.service", " "],
      priority: "3",
      since: "-1h",
      until: "now",
      boot: "-1",
      grep: "fail",
      lines: "99999",
      kernel: "true",
    });
    expect(query).toMatchObject({
      units: ["ssh.service"],
      priority: 3,
      since: "-1h",
      until: "now",
      boot: "-1",
      grep: "fail",
      lines: 5000,
      kernel: true,
    });
    expect(parseJournalQuery({}).lines).toBe(300);
    const bad = [
      { unit: "rm -rf" },
      { unit: Array.from({ length: 21 }, (_, i) => `u${i}.service`) },
      { priority: "9" },
      { since: "soon" },
      { boot: "x" },
      { grep: "a".repeat(201) },
      { grep: "a\nb" },
    ];
    for (const input of bad)
      expect(() => parseJournalQuery(input)).toThrow(HostScriptError);
  });

  it("builds journalctl arguments and the fallback script", () => {
    const query = parseJournalQuery({
      unit: "ssh.service",
      priority: "4",
      since: "today",
      until: "now",
      boot: "0",
      grep: "it's",
      kernel: true,
    });
    const args = journalArgs(query, { follow: true });
    expect(args).toContain("-f");
    expect(args).toContain("-u 'ssh.service'");
    expect(args).toContain("-k");
    expect(args).toContain("-p 4");
    expect(args).toContain("-g 'it'\\''s'");
    expect(journalArgs(query, { useGrep: false })).not.toContain("-g");
    expect(() => journalArgs({ units: ["bad unit"], kernel: false })).toThrow(
      HostScriptError,
    );
    const script = journalScript(query);
    expect(script).toContain("@@TERMIX_NOGREP@@");
    expect(script).toContain("-n 5000");
  });

  it("parses entries and searches on our side when -g is missing", () => {
    const line = (message: unknown, extra: Record<string, unknown> = {}) =>
      JSON.stringify({
        __REALTIME_TIMESTAMP: "1700000000000000",
        PRIORITY: "3",
        _SYSTEMD_UNIT: "ssh.service",
        _COMM: "sshd",
        _PID: "42",
        MESSAGE: message,
        ...extra,
      });
    expect(parseEntry("not json")).toBeNull();
    expect(parseEntry("{broken")).toBeNull();
    expect(parseEntry(line([104, 105, "x"]))?.message).toBe("hi");
    expect(parseEntry(line(null, { PRIORITY: "x" }))).toMatchObject({
      message: "",
      priority: 6,
      ident: "sshd",
      time: 1700000000000,
    });
    expect(parseEntry(line(5, { __REALTIME_TIMESTAMP: "x" }))).toMatchObject({
      message: "5",
      time: 0,
    });

    const query = parseJournalQuery({ grep: "FAIL", lines: "1" });
    const output = `junk\n@@TERMIX_NOGREP@@\n${line("one failed")}\n${line("ok")}\n${line("two failed")}\n`;
    expect(parseJournal(output, query).map((e) => e.message)).toEqual([
      "two failed",
    ]);
    expect(parseJournal(`${line("plain")}\n`, query)).toHaveLength(1);
  });

  it("reads boots, disk use and vacuum limits", () => {
    expect(BOOTS_SCRIPT).toContain("--list-boots");
    const boots = parseBoots(
      [
        "IDX BOOT ID FIRST ENTRY LAST ENTRY",
        " -1 0123456789abcdef0123456789abcdef Mon 2026-12-14 08:00:01 UTC Mon 2026-12-14 20:00:00 UTC",
        "  0 fedcba9876543210fedcba9876543210 Tue 2026-12-15 08:00:01 UTC",
      ].join("\n"),
    );
    expect(boots.map((b) => b.offset)).toEqual([0, -1]);
    expect(boots[1].last).toContain("2026-12-14");
    expect(boots[0].last).toBe("");
    expect(
      parseUsage(
        "Archived and active journals take up 1.2G in the file system.",
      ),
    ).toBe("1.2G");
    expect(parseUsage("nothing")).toBe("");
    expect(vacuumScript({ size: "500M", time: "4w" })).toContain(
      "--vacuum-size=500M --vacuum-time=4w",
    );
    expect(() => vacuumScript({})).toThrow(/size or an age/);
    expect(() => vacuumScript({ size: "lots" })).toThrow(/500M/);
    expect(() => vacuumScript({ time: "ages" })).toThrow(/7d/);
  });
});

describe("systemd", () => {
  it("checks unit and service names", () => {
    expect(isUnit("ssh.service")).toBe(true);
    expect(isUnit("ssh")).toBe(false);
    expect(unitType("a.timer")).toBe("timer");
    expect(isWritableUnitName("a.service")).toBe(true);
    expect(isWritableUnitName("dev-sda.device")).toBe(false);
    expect(isWritableUnitName("a\\x2d.service")).toBe(false);
    expect(isOpenRcName("sshd")).toBe(true);
    expect(requireUnit("a.socket")).toBe("a.socket");
    expect(() => requireUnit("nope")).toThrow(HostScriptError);
    expect(requireService("sshd", "openrc")).toBe("sshd");
    expect(() => requireService("bad name", "openrc")).toThrow(/service name/);
    expect(requireService("a.service", "systemd")).toBe("a.service");
  });

  it("reads the detect output", () => {
    expect(
      parseDetect(
        "init=systemd\nversion=257\nos=Debian\nhostname=box\nuid=0\njournal=1\nfailed=2\n",
      ),
    ).toEqual({
      init: "systemd",
      version: "257",
      os: "Debian",
      hostname: "box",
      root: true,
      journal: true,
      failed: 2,
    });
    expect(parseDetect("init=weird\n")).toMatchObject({
      init: "none",
      root: false,
      failed: 0,
    });
  });

  it("lists units from both systemctl lists", () => {
    expect(listUnitsScript("all")).toContain("--type=service,socket");
    expect(listUnitsScript("timer")).toContain("--type=timer");
    expect(() => listUnitsScript("swap" as "timer")).toThrow(/Unknown/);
    const units = parseUnitList(
      [
        "● ssh.service loaded active running OpenBSD Secure Shell server",
        "getty@tty1.service loaded active running Getty on tty1",
        "getty@.service loaded inactive dead template",
        "noformat",
        "",
        "@@TERMIX_FILES@@",
        "ssh.service enabled enabled",
        "old.service masked -",
        "getty@.service enabled enabled",
        "",
      ].join("\n"),
    );
    expect(units.map((u) => [u.name, u.load, u.fileState, u.preset])).toEqual([
      ["getty@tty1.service", "loaded", "", ""],
      ["old.service", "masked", "masked", ""],
      ["ssh.service", "loaded", "enabled", "enabled"],
    ]);
  });

  it("builds detail, action and is-active scripts", () => {
    expect(detailScript("ssh.service")).toContain("-p CanReload");
    expect(
      parseDetail(
        "ssh.service",
        "Id=ssh.service\n@@TERMIX_STATUS@@\n active\n",
      ),
    ).toEqual({
      name: "ssh.service",
      props: { Id: "ssh.service" },
      status: "active",
    });
    expect(actionScript("ssh.service", "enable-now")).toContain(
      "systemctl enable --now -- 'ssh.service'",
    );
    expect(() => actionScript("ssh.service", "explode" as "start")).toThrow(
      /Unknown action/,
    );
    expect(isActiveScript(["a.service", "b.service"])).toContain(
      "'a.service' 'b.service'",
    );
    expect([...parseIsActive(["a.service", "b.service"], "active\n")]).toEqual([
      ["a.service", "active"],
      ["b.service", "unknown"],
    ]);
  });

  it("reads timers in the order they fire", () => {
    expect(parseSystemdTime(undefined)).toBeNull();
    expect(parseSystemdTime("n/a")).toBeNull();
    expect(parseSystemdTime("Thu 2026-10-22 02:03:51 UTC")).toBe(
      Date.UTC(2026, 9, 22, 2, 3, 51),
    );
    const timers = parseTimers(
      [
        "Id=late.timer",
        "Description=Late",
        "ActiveState=active",
        "UnitFileState=enabled",
        "NextElapseUSecRealtime=Fri 2026-10-23 00:00:00 UTC",
        "LastTriggerUSec=n/a",
        "Triggers=late.service",
        "TimersCalendar={ OnCalendar=daily ; next_elapse=x }",
        "TimersCalendar={ OnCalendar=weekly ; next_elapse=y }",
        "",
        "Id=soon.timer",
        "NextElapseUSecRealtime=Thu 2026-10-22 00:00:00 UTC",
        "TimersMonotonic={ OnBootUSec=15min ; next_elapse=0 }",
        "",
        "Id=other.service",
        "",
        "no equals here",
      ].join("\n"),
    );
    expect(timers.map((t) => t.name)).toEqual(["soon.timer", "late.timer"]);
    expect(timers[1]).toMatchObject({
      activates: "late.service",
      schedule: ["OnCalendar=daily", "OnCalendar=weekly"],
      last: null,
    });
    expect(timers[0]).toMatchObject({
      schedule: ["OnBootUSec=15min"],
      description: "",
      activates: "",
    });
  });
});

describe("openrc", () => {
  it("maps service states and runlevels", () => {
    const units = parseOpenRcList(
      [
        " sshd [ started ]",
        " cron [ crashed ]",
        " net [ starting ]",
        " web [ stopping ]",
        " udev [ hotplugged ]",
        " old [ stopped ]",
        "garbage",
        "@@TERMIX_RUNLEVELS@@",
        " sshd | default",
        " extra | ",
        "nothing here",
      ].join("\n"),
    );
    const by = Object.fromEntries(units.map((u) => [u.name, u]));
    expect(by.sshd).toMatchObject({
      active: "active",
      sub: "running",
      fileState: "enabled",
      description: "Runlevels: default",
    });
    expect(by.cron.active).toBe("failed");
    expect(by.net.active).toBe("activating");
    expect(by.web.active).toBe("deactivating");
    expect(by.udev).toMatchObject({ active: "inactive", sub: "hotplugged" });
    expect(by.old).toMatchObject({ active: "inactive", sub: "stopped" });
    expect(by.extra).toMatchObject({ fileState: "disabled", description: "" });
  });

  it("builds rc-service and rc-update calls", () => {
    for (const action of OPENRC_ACTIONS)
      expect(openRcActionScript("sshd", action)).toContain("'sshd'");
    expect(openRcActionScript("sshd", "enable")).toContain("rc-update add");
    expect(openRcActionScript("sshd", "disable")).toContain("rc-update del");
    expect(() => openRcActionScript("sshd", "mask")).toThrow(/can't do that/);
    expect(() => openRcActionScript("bad name", "start")).toThrow(
      /service name/,
    );
    expect(openRcStatusScript("sshd")).toContain("rc-service 'sshd' status");
  });
});

describe("shell wrappers", () => {
  it("builds each shell mode", () => {
    expect(scriptShell("plain")).toContain("exec bash -s");
    expect(scriptShell("auto")).toContain("sudo -n true");
    expect(scriptShell("root")).toContain("sudo -n env");
    expect(scriptShell("root-only")).toContain("This needs root");
  });

  it("sends a sudo password on stdin and refuses line breaks", () => {
    const { command, stdin } = passwordSudoScript("id -u", "pw");
    expect(command).toContain("bash -s");
    expect(stdin.split("\n")[1]).toBe("pw");
    expect(() => passwordSudoScript("id", "a\nb")).toThrow(/line break/);
  });

  it("finds script errors and sudo answers", () => {
    expect(
      scriptError("ok\nSCRIPT_ERR:first\nSERVICES_ERR:second\nother"),
    ).toBe("first\nsecond");
    expect(errLine("it's bad")).toBe("echo 'SCRIPT_ERR:it'\\''s bad'");
    expect(SUDO_REFUSED_RE.test("sudo: a password is required")).toBe(true);
    expect(SUDO_WRONG_RE.test("Sorry, try again.")).toBe(true);
    expect(NOT_SUDOER_RE.test("bob is not in the sudoers file")).toBe(true);
    expect(watchdog("tail -f x")).toContain("trap 'kill $P");
    expect(streamCommand("ls", false)).toMatch(/^exec bash -c /);
    expect(streamCommand("ls", true)).toContain("sudo -n true");
  });
});
