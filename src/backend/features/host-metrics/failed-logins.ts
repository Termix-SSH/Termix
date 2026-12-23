/**
 * Alerts for many failed logins on a host, from the auth log, the journal or
 * lastb, whichever the SSH user (or its saved sudo password) can read.
 */

import { execCommand } from "../../hosts/commands.js";
import { posixScript } from "../../hosts/scripts/shell.js";
import { shellQuote } from "../../../types/shell-quote.js";
import { startHostAlerts } from "../shared/host-alerts.js";
import type { FeatureContext } from "../types.js";
import { MANAGER_CONNECTION, sudoPasswordOf } from "./helpers.js";
import type { MetricsPoller } from "./poller.js";
import { logTime } from "./widgets/login-stats-collector.js";

export const FAILED_LOGIN_SETTING = "failedLoginAlert";
export const DEFAULT_FAILED_COUNT = 10;
export const DEFAULT_FAILED_MINUTES = 10;

const LINES = 2000;

/** Prints NOW, ZONE, SOURCE and then the failed login lines. */
export function failedLoginScript(minutes: number): string {
  const read = `F=/var/log/auth.log; [ -e "$F" ] || F=/var/log/secure
if [ -r "$F" ]; then
  echo "SOURCE file"; grep 'Failed password' "$F" 2>/dev/null | tail -n ${LINES}
elif command -v journalctl >/dev/null 2>&1 && { [ "$(id -u)" = 0 ] || id -nG | tr ' ' '\\n' | grep -qxE 'adm|systemd-journal|wheel'; }; then
  echo "SOURCE journal"; journalctl -q --no-pager -o short-iso --since "@$(( $(date +%s) - ${minutes} * 60 ))" -t sshd -t sshd-session 2>/dev/null | grep 'Failed password' | tail -n ${LINES}
elif [ -r /var/log/btmp ] && command -v lastb >/dev/null 2>&1; then
  echo "SOURCE lastb"; lastb -i --time-format iso -n ${LINES} 2>/dev/null
else
  exit 3
fi`;
  return `echo "NOW $(date +%s)"; echo "ZONE $(date +%z)"
R=${shellQuote(read)}
(eval "$R") || { [ -n "$TERMIX_PW" ] && [ "$(id -u)" != 0 ] && printf '%s\\n' "$TERMIX_PW" | sudo -k -S -p '' sh -c "$R" 2>/dev/null; } || echo "SOURCE none"`;
}

/** How many failed logins the output shows in the last `minutes`. */
export function countFailedLogins(
  stdout: string,
  minutes: number,
): { readable: boolean; count: number } {
  const lines = stdout.split("\n");
  const value = (name: string) =>
    lines.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1);
  const source = value("SOURCE")?.trim();
  if (!source || source === "none") return { readable: false, count: 0 };
  const now = new Date(Number(value("NOW")) * 1000);
  const zone = value("ZONE")?.trim() ?? "+0000";
  const since = now.getTime() - minutes * 60_000;
  let count = 0;
  for (const line of lines) {
    let time: number;
    if (source === "lastb") {
      if (line.startsWith("btmp")) continue;
      const iso = /\d{4}-\d\d-\d\dT\S+/.exec(line)?.[0];
      time = iso ? Date.parse(iso) : NaN;
    } else {
      if (!line.includes("Failed password")) continue;
      time = Date.parse(logTime(line, zone, now));
    }
    if (!(time >= since)) continue;
    count += Number(/message repeated (\d+) times/.exec(line)?.[1] ?? 1);
  }
  return { readable: true, count };
}

function bounded(value: unknown, fallback: number, max: number): number {
  const number = Math.floor(Number(value));
  return number >= 1 ? Math.min(number, max) : fallback;
}

export function startFailedLoginAlerts(
  ctx: FeatureContext,
  poller: Pick<MetricsPoller, "resolve">,
) {
  return startHostAlerts({
    ctx,
    setting: FAILED_LOGIN_SETTING,
    category: "host-metrics.failed_logins",
    tab: "host-metrics",
    probe: async (hostId) => {
      const userId = ctx.currentActor();
      const host = userId ? await poller.resolve(hostId, userId) : null;
      if (!host) return [];
      const settings = await ctx.settings.getAll("host", hostId);
      const limit = bounded(
        settings.failedLoginCount,
        DEFAULT_FAILED_COUNT,
        1000,
      );
      const minutes = bounded(
        settings.failedLoginMinutes,
        DEFAULT_FAILED_MINUTES,
        1440,
      );
      const { command, stdin } = posixScript(
        failedLoginScript(minutes),
        sudoPasswordOf(host) ?? "",
      );
      const output = await ctx.ssh.withConnection(
        host,
        MANAGER_CONNECTION,
        (client) => execCommand(client as never, command, 20_000, stdin),
      );
      const { readable, count } = countFailedLogins(output.stdout, minutes);
      if (!readable) {
        return [
          {
            key: "unreadable",
            title: "Can't check for failed logins",
            body: "The auth log, journal and lastb can't be read. The SSH user needs to be in the adm group, or the host needs a saved sudo password.",
          },
        ];
      }
      return count >= limit
        ? [
            {
              key: "failed-logins",
              title: "Many failed logins",
              body: `${count} failed logins in ${minutes} minutes`,
            },
          ]
        : [];
    },
  });
}
