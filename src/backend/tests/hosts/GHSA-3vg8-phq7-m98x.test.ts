import { describe, expect, it } from "vitest";
import { classifyKeyboardInteractive } from "../../hosts/connect/keyboard-interactive.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";
import { sampleSections } from "../../hosts/scripts/index.js";
import {
  parseDfMounts,
  parseTopMemory,
} from "../../features/host-metrics/managers/simple-reads.js";
import { parseRouterOsUptime } from "../../features/host-metrics/routeros.js";
import { detectFirewall } from "../../features/host-metrics/widgets/firewall-collector.js";
import { readBsdBattery } from "../../features/host-metrics/widgets/bsd.js";
import { readTemperature } from "../../features/host-metrics/widgets/temperature-collector.js";
import { stripSudoPrompts } from "../../features/shared/sudo.js";
import { tidyCapture } from "../../features/ssh-terminal/tmux-capture.js";
import { readable } from "../../features/host-metrics/upkeep/follow.js";
import { parseDarwinCpuUsageLine } from "../../features/host-metrics/widgets/cpu-collector.js";
import { parseAmdgpuOutput } from "../../features/host-metrics/widgets/gpu-collector.js";
import { readLogins } from "../../features/host-metrics/widgets/login-stats-collector.js";
import { parseXml } from "../../features/cloud-providers/providers/xml.js";
import { looksLikeMobaXterm } from "../../features/import-export/importers/mobaxterm.js";
import {
  looksLikeRdp,
  parseRdpFiles,
} from "../../features/import-export/importers/rdp.js";
import { parseRemmina } from "../../features/import-export/importers/remmina.js";
import { parseSshConfig } from "../../hosts/import/ssh-config.js";
import { isAtPasswordPrompt } from "../../../types/ssh-terminal/password-prompt.js";
import { redactText } from "../../logging/logger.js";
import { normalizeRegistry } from "../../features/docker/registry.js";
import { cleanRoot } from "../../features/file-manager/search.js";
import { normalizeAddr } from "../../features/vault/vault-client.js";
import { isSecurityKeyFile } from "../../hosts/ssh-key-utils.js";
import { fileNamePart } from "../../utils/csv.js";
import { capLines } from "../../utils/cap-lines.js";

const SIZE = 400_000;
const fill = (text: string, size = SIZE) =>
  text.repeat(Math.ceil(size / text.length));

const host = { id: 1, ip: "10.0.0.1", username: "me" } as SshConnectHost;

const slow = <T>(run: () => T) => {
  try {
    return run();
  } catch {
    // Refused is fine, slow is not.
  }
};

const firewall = (tool: string, stdout: string) => () => {
  slow(() =>
    detectFirewall((name) =>
      name === tool ? { stdout, stderr: "", code: 0 } : null,
    ),
  );
};

describe("GHSA-3vg8-phq7-m98x text from a host never keeps the server busy", () => {
  it.each<[string, () => unknown, number?]>([
    [
      "a login prompt",
      () =>
        classifyKeyboardInteractive(
          {
            name: "",
            instructions: "",
            prompts: [
              {
                prompt:
                  fill("choose", 11_000) +
                  fill("push", 12_000) +
                  fill("x", 1e4),
              },
            ],
          },
          host,
        ),
    ],
    [
      "a sensor line",
      () =>
        readTemperature(
          sampleSections(`\n@@SENSORS\n${fill(" ")}x\n@@END\n`) as never,
        ),
    ],
    ["a mount line", () => parseDfMounts(`a 1${fill(" ")}x`)],
    ["a process line", () => parseTopMemory(`1 a${fill("1")}x ${fill(" ")}`)],
    ["an uptime", () => parseRouterOsUptime(capLines(fill("1")))],
    ["iptables rules", firewall("iptables-save", fill("*a\n"))],
    ["nft rules", firewall("nft", fill('\\"'))],
    [
      "a battery",
      () =>
        readBsdBattery(
          { BATTERY: `InternalBattery\t1%;${fill(" ")}` } as never,
          "darwin",
        ),
    ],
    ["sudo prompts", () => stripSudoPrompts(fill("[sudo] password for "))],
    ["a terminal screen", () => tidyCapture(`${fill(" ")}x${fill("\n")}x`)],
    ["a registry name", () => normalizeRegistry(`a${fill("/")}\nx`)],
    ["a server address", () => normalizeAddr(`${fill("/")}x`)],
    ["a file name", () => fileNamePart(`${fill("-.")}x`)],
    ["a folder", () => cleanRoot(`/a${fill("/")}x`)],
    [
      "a private key",
      () => isSecurityKeyFile(fill("-----BEGIN OPENSSH PRIVATE KEY-----", 2e6)),
    ],
    ["update output", () => readable(`${fill("\r")}x${fill("a")}`)],
    ["a CPU line", () => parseDarwinCpuUsageLine(fill("1"))],
    [
      "a graphics card",
      () => parseAmdgpuOutput(`card=0\nlspci="a" "b" "${fill("[")}"\nname=x\n`),
    ],
    ["a login", () => readLogins({ FAILED: `from ${fill(":")}` })],
    ["an XML answer", () => slow(() => parseXml(`<${fill("a")}<`))],
    ["an SSH config", () => parseSshConfig(`a${fill(" ")}x\u2028y`)],
    ["a MobaXterm file", () => looksLikeMobaXterm(fill("\n"))],
    ["an RDP file", () => looksLikeRdp(fill("\n"))],
    [
      "RDP settings",
      () => parseRdpFiles([{ name: "a.rdp", content: `${fill(" ")}x` }]),
    ],
    [
      "a Remmina file",
      () =>
        slow(() =>
          parseRemmina([{ name: "a", content: `[remmina]\na${fill(" ")}x\n` }]),
        ),
    ],
    ["a typing prompt", () => isAtPasswordPrompt(`${fill("*")}x`)],
    // The slowest one, a busy runner needs up to 2 seconds.
    ["a log line", () => redactText(fill("eyJ-")), 5000],
  ])("reads %s at once", (_name, run, limit = 1500) => {
    const from = performance.now();
    run();
    expect(performance.now() - from).toBeLessThan(limit);
  });

  it("cuts long lines but keeps JSON whole", () => {
    const json = `[${"1,".repeat(6000)}1]`;
    expect(capLines(`${"a".repeat(9000)}\n${json}\nb`).split("\n")).toEqual([
      "a".repeat(8192),
      json,
      "b",
    ]);
  });
});
