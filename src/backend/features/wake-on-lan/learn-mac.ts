/**
 * Fills in a host's MAC address the first time someone who may edit it has a
 * terminal open, so it can be woken later.
 */

import { normalizeMac } from "../../../types/wake-on-lan/host-settings.js";
import { touchHost } from "../../database/routes/host-plugin-settings.js";
import { powerShellCommand } from "../../hosts/commands.js";
import { hostLock } from "../../hosts/locks.js";
import { runExec, type ExecClient } from "../../hosts/connect/run-exec.js";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import type { Waker } from "./waker.js";

const EXEC = { timeoutMs: 10_000, maxOutputBytes: 4096 };

/**
 * Prints the address of the network card this connection came in on, then of
 * the one with the default route: a VPN's own interface has none.
 */
export const POSIX_SCRIPT = `PATH="$PATH:/usr/sbin:/sbin"
set -- $SSH_CONNECTION
if command -v ip >/dev/null 2>&1; then
devs="$(ip -o addr show 2>/dev/null | awk -v a="$3" '{split($4,p,"/"); if (a != "" && p[1] == a) print $2}') $(ip -o route show default 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "dev") print $(i+1)}')"
for d in $devs; do cat "/sys/class/net/\${d%%@*}/address" 2>/dev/null; done
else
d="$(route -n get default 2>/dev/null | awk '/interface:/{print $2}')"
[ -n "$d" ] && ifconfig "$d" 2>/dev/null | awk '/ether|lladdr/{print $2}'
fi
exit 0
`;

const WINDOWS_COMMAND = powerShellCommand(
  "Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | ForEach-Object { (Get-NetAdapter -InterfaceIndex $_.InterfaceIndex).MacAddress }",
);

/**
 * The first address that belongs to a real card. Made up ones (containers,
 * most VMs, private Wi-Fi addresses) have the "locally administered" bit set
 * and nothing listens for a packet to them.
 */
export function pickMac(output: string): string | null {
  for (const line of output.split(/\r?\n/)) {
    const mac = normalizeMac(line);
    if (!mac || mac === "00:00:00:00:00:00") continue;
    if ((parseInt(mac.slice(0, 2), 16) & 3) !== 0) continue;
    return mac;
  }
  return null;
}

export type LearnMac = (hostId: number, client: ExecClient) => Promise<void>;

export function createMacLearner(ctx: PluginContext, waker: Waker): LearnMac {
  const tried = new Set<number>();
  return async (hostId, client) => {
    if (tried.has(hostId)) return;
    // Routers and other devices may not survive a second channel.
    const server = String(
      (client as { _remoteVer?: unknown })._remoteVer ?? "",
    );
    if (!/^(OpenSSH|dropbear|Tailscale)/i.test(server)) return;
    if ((await waker.settings(hostId)).macAddress) return;
    if (!(await ctx.hosts.checkAccess(hostId, "edit")).hasAccess) return;
    if (hostLock(hostId)) return;
    tried.add(hostId);
    const { stdout } = /windows/i.test(server)
      ? await runExec(client, WINDOWS_COMMAND, EXEC)
      : await runExec(client, "sh -s", { ...EXEC, stdin: POSIX_SCRIPT });
    const mac = pickMac(stdout);
    if (!mac || (await waker.settings(hostId)).macAddress) return;
    await ctx.settings.setHost(hostId, "macAddress", mac);
    await touchHost(hostId);
  };
}
