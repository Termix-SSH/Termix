import i18n from "i18next";
import { askCareful } from "@/components/surface/careful-confirm";
import { getSessionInfo } from "../../session-registry";
import {
  getBroadcastState,
  setBroadcastMembers,
  stopBroadcast,
} from "./broadcast-store";

type Ask = Parameters<typeof askCareful>[0];

/**
 * Sets the group. Asks first when typing would now reach a host marked "Be
 * careful": on start for every member, later for the ones being added.
 */
export async function askBroadcastMembers(
  ask: Ask,
  next: readonly string[],
): Promise<void> {
  const { members } = getBroadcastState();
  const reached = members.length > 1 ? members : [];
  const added = next.filter((id) => !reached.includes(id));
  const ok =
    next.length < 2 ||
    (await askCareful(
      ask,
      added.map((id) => getSessionInfo(id)?.hostId),
      {
        title: i18n.t("careful.typeTitle", { count: next.length }),
        confirmLabel: i18n.t("careful.typeConfirm"),
      },
    ));
  if (ok) setBroadcastMembers(next);
}

/** Starts a group, adds the terminal to it, or ends it from a member. */
export function toggleBroadcast(ask: Ask, id: string): void {
  const { members } = getBroadcastState();
  if (members.includes(id)) stopBroadcast();
  else void askBroadcastMembers(ask, [...members, id]);
}
