import type {
  PasswordFillResult,
  TerminalHandle,
  TerminalInputModes,
} from "../../terminal/terminal-types";
import { formatPaste, isSignalKey, translateInput } from "./translate-input";

/** What a group member is asked to type, sent to the frame that holds it. */
export type BroadcastPayload =
  | {
      kind: "typed";
      typed: string;
      modes: TerminalInputModes;
      signal: boolean;
    }
  | { kind: "text"; text: string; run?: boolean; raw?: boolean };

export type BroadcastTarget = Pick<
  TerminalHandle,
  "isConnected" | "isAtPasswordPrompt" | "getInputModes" | "injectInput"
>;

export type BroadcastResult = "sent" | "skipped";

/**
 * Types into one member, in the frame that holds it, so its own modes and
 * password prompt decide. A password typed elsewhere never lands here.
 */
export function applyBroadcast(
  target: BroadcastTarget,
  payload: BroadcastPayload,
): BroadcastResult {
  if (!target.isConnected()) return "skipped";
  if (payload.kind === "typed") {
    if (target.isAtPasswordPrompt() && !payload.signal) return "skipped";
    target.injectInput(
      translateInput(payload.typed, payload.modes, target.getInputModes()),
    );
    return "sent";
  }
  if (target.isAtPasswordPrompt() && !isSignalKey(payload.text)) {
    return "skipped";
  }
  const body = payload.raw
    ? payload.text
    : formatPaste(payload.text, target.getInputModes().bracketedPaste);
  target.injectInput(payload.run ? `${body}\r` : body);
  return "sent";
}

export type { PasswordFillResult };
