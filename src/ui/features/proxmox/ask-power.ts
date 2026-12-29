import { askCareful } from "@/components/surface/careful-confirm";
import type { HostId } from "@/lib/careful-hosts";
import type { PowerAction } from "./api";

/**
 * Asks before a guest goes down: always for a hard stop, and for the rest
 * only when its linked host is marked "Be careful".
 */
export function askPower(
  ask: Parameters<typeof askCareful>[0],
  t: (key: string, options?: Record<string, unknown>) => string,
  guest: { name: string; hostId: HostId },
  action: PowerAction,
): Promise<boolean> {
  if (action === "start") return Promise.resolve(true);
  const { name, hostId } = guest;
  const question =
    action === "stop"
      ? {
          title: t("confirmStop.title", { name }),
          description: t("confirmStop.hint"),
          confirmLabel: t("actions.stop"),
        }
      : {
          title: t(`careful.${action}Title`, { name }),
          confirmLabel: t(`actions.${action}`),
        };
  return askCareful(ask, [hostId], question, action === "stop");
}
