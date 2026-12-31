import type { TerminalHandle } from "../../terminal/terminal-types";
import { textInput } from "../broadcast/broadcast-apply";
import {
  getBroadcastState,
  sendToBroadcastGroup,
} from "../broadcast/broadcast-store";

export interface CommandSent {
  sent: number;
  skipped: number;
  /** Written for a password prompt, so it is not kept. */
  secret: boolean;
}

/**
 * Sends the command box's text where typing would go: the broadcast group,
 * or only this terminal outside one, while it is paused and at a password
 * prompt.
 */
export async function sendCommand(
  tabId: string | undefined,
  handle: TerminalHandle,
  text: string,
  run: boolean,
): Promise<CommandSent> {
  const secret = handle.isAtPasswordPrompt();
  const { members, paused } = getBroadcastState();
  // Enter is pressed for them, so a line break left at the end is not wanted.
  const body = run ? text.replace(/\n+$/, "") : text;
  if (!secret && !paused && tabId && members.includes(tabId)) {
    return { ...(await sendToBroadcastGroup(body, { run })), secret };
  }
  if (!handle.isConnected()) return { sent: 0, skipped: 1, secret };
  handle.injectInput(textInput(handle, { text: body, run }));
  return { sent: 1, skipped: 0, secret };
}
