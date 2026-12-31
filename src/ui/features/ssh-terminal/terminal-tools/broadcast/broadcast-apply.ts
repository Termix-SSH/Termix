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

type BroadcastTarget = Pick<
  TerminalHandle,
  "isConnected" | "isAtPasswordPrompt" | "getInputModes" | "injectInput"
>;

export type BroadcastResult = "sent" | "skipped";

/** Text as a terminal takes it: one paste, with Enter after it when asked. */
export function textInput(
  target: Pick<BroadcastTarget, "getInputModes">,
  { text, raw, run }: { text: string; raw?: boolean; run?: boolean },
): string {
  const body = raw
    ? text
    : formatPaste(text, target.getInputModes().bracketedPaste);
  return run ? `${body}\r` : body;
}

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
  target.injectInput(textInput(target, payload));
  return "sent";
}

export type { PasswordFillResult };
