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

const firewall = (tool: string, stdout: string) => () => {
  try {
    detectFirewall((name) =>
      name === tool ? { stdout, stderr: "", code: 0 } : null,
    );
  } catch {
    // Refused is fine, slow is not.
  }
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
